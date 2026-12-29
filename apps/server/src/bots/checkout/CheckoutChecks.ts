import {
  CheckoutRun,
  type CheckoutEvidence,
  type CheckoutValidity,
  type CheckoutSubtotal,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import {
  CheckoutError,
  type CheckoutTarget,
  corrected,
  hash,
  isRun,
  originalRevision,
} from "./Checkout.ts";
import * as Browser from "./CheckoutBrowser.ts";
import { makeWorkspace, replaceCondition } from "./CheckoutWorkspace.ts";

const encodeRun = Schema.encodeEffect(Schema.fromJsonString(CheckoutRun));
const decodeRun = Schema.decodeEffect(Schema.fromJsonString(CheckoutRun));
const invalid = (code: CheckoutError["code"] = "invalid_evidence") => new CheckoutError({ code });

function consistent(run: CheckoutRun) {
  if (
    !isRun(run) ||
    run.checkId !== Browser.checkId ||
    run.viewport.width !== Browser.target.viewport.width ||
    run.viewport.height !== Browser.target.viewport.height ||
    !Number.isFinite(Date.parse(run.startedAt)) ||
    !Number.isFinite(Date.parse(run.finishedAt)) ||
    Date.parse(run.finishedAt) < Date.parse(run.startedAt) ||
    new Set(run.observations.map((item) => item.captureId)).size !== Browser.cases.length
  )
    return false;
  const passed = run.observations.filter((item) => item.passed).length;
  return (
    run.passed === passed &&
    run.failed === Browser.cases.length - passed &&
    run.exitCode === (run.failed ? 1 : 0) &&
    Browser.cases.every((check, index) => {
      const row = run.observations[index];
      return (
        row?.subtotalCents === check.subtotalCents &&
        row.expectedTotalCents === check.expectedTotalCents &&
        row.subtotalCents + row.shippingCents === row.totalCents &&
        row.passed === (row.totalCents === row.expectedTotalCents)
      );
    })
  );
}

function reproduced(run: CheckoutRun) {
  return (
    consistent(run) &&
    run.baselineId === null &&
    run.revision === originalRevision &&
    run.diff === "" &&
    run.failed === 1 &&
    run.observations[1]?.totalCents === 5500
  );
}

export function comparable({ baseline, after }: CheckoutEvidence) {
  return (
    reproduced(baseline) &&
    consistent(after) &&
    after.baselineId === baseline.id &&
    after.id !== baseline.id &&
    after.jobId === baseline.jobId &&
    after.worktreeId === baseline.worktreeId &&
    after.baseSha === baseline.baseSha &&
    after.browserVersion === baseline.browserVersion &&
    Date.parse(after.startedAt) >= Date.parse(baseline.finishedAt)
  );
}

export const make = Effect.gen(function* () {
  const workspace = yield* makeWorkspace;
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const load = Effect.fn("CheckoutChecks.load")(
    function* (target: CheckoutTarget, id: string) {
      const [row] = yield* sql<{
        payload: string;
        invalidated: number;
      }>`SELECT payload,invalidated FROM checkout_runs WHERE id=${id} AND job_id=${target.jobId}`;
      if (!row || row.invalidated) return yield* invalid("stale");
      const record = yield* decodeRun(row.payload);
      if (
        record.id !== id ||
        record.jobId !== target.jobId ||
        record.baseSha !== target.baseSha ||
        !consistent(record)
      )
        return yield* invalid();
      return record;
    },
    Effect.mapError(CheckoutError.wrap("invalid_evidence")),
  );

  const readCapture = Effect.fn("CheckoutChecks.readCapture")(
    function* (run: CheckoutRun, subtotal: CheckoutSubtotal) {
      const row = run.observations.find((item) => item.subtotalCents === subtotal);
      if (!row) return yield* invalid();
      const [capture] = yield* sql<{
        png: Uint8Array;
      }>`SELECT png FROM checkout_captures WHERE run_id=${run.id} AND subtotal_cents=${subtotal} AND digest=${row.captureId}`;
      if (!capture || hash(capture.png) !== row.captureId)
        return yield* invalid("capture_unavailable");
      return capture.png;
    },
    Effect.mapError(CheckoutError.wrap("capture_unavailable")),
  );
  const checkCaptures = Effect.fn("CheckoutChecks.checkCaptures")(function* (run: CheckoutRun) {
    for (const row of run.observations) yield* readCapture(run, row.subtotalCents);
  });
  const inspect = (target: CheckoutTarget) => workspace.inspect(target.workspaceRoot, target);
  const execute = Effect.fn("CheckoutChecks.execute")(
    function* (
      target: CheckoutTarget,
      baseline: CheckoutRun | null,
      authorize: Effect.Effect<void, CheckoutError> = Effect.void,
    ) {
      const before = yield* inspect(target);
      if (
        baseline
          ? !reproduced(baseline) || baseline.worktreeId !== before.worktreeId
          : before.revision !== originalRevision
      )
        return yield* invalid("not_reproduced");
      if (baseline) yield* checkCaptures(baseline);
      const id = yield* random.uuidV4();
      const startedAt = DateTime.formatIso(yield* DateTime.now);
      yield* authorize;
      const result = yield* Browser.probe(before.html);
      const current = yield* inspect(target);
      if (current.worktreeId !== before.worktreeId || current.revision !== before.revision)
        return yield* invalid("stale");
      const record: CheckoutRun = {
        ...result.summary,
        id,
        jobId: target.jobId,
        baselineId: baseline?.id ?? null,
        worktreeId: before.worktreeId,
        baseSha: target.baseSha,
        revision: before.revision,
        diff: before.diff,
        startedAt,
        finishedAt: DateTime.formatIso(yield* DateTime.now),
      };
      if (!baseline && !reproduced(record)) return yield* invalid("not_reproduced");
      if (baseline && !comparable({ baseline, after: record }))
        return yield* invalid("inconsistent");
      const payload = yield* encodeRun(record);
      yield* authorize;
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`INSERT INTO checkout_runs (id,job_id,payload) VALUES (${id},${target.jobId},${payload})`;
          for (const { captureId, subtotalCents } of record.observations) {
            const png = result.captures.get(captureId);
            if (!png) return yield* invalid("capture_unavailable");
            yield* sql`INSERT INTO checkout_captures (run_id,subtotal_cents,digest,png) VALUES (${id},${subtotalCents},${captureId},${new Uint8Array(png)})`;
          }
          yield* checkCaptures(record);
        }),
      );
      return record;
    },
    Effect.mapError(CheckoutError.wrap("invalid_evidence")),
  );

  const repair = Effect.fn("CheckoutChecks.repair")(function* (
    target: CheckoutTarget,
    baselineId: string,
    authorize: Effect.Effect<void, CheckoutError>,
  ) {
    yield* authorize;
    const baseline = yield* load(target, baselineId);
    const current = yield* inspect(target);
    if (!reproduced(baseline) || current.worktreeId !== baseline.worktreeId)
      return yield* invalid();
    yield* checkCaptures(baseline);
    yield* authorize;
    if (current.condition !== corrected) yield* replaceCondition(current);
    const after = yield* inspect(target);
    if (after.condition !== corrected || after.worktreeId !== baseline.worktreeId)
      return yield* invalid("stale");
  });
  const validate = Effect.fn("CheckoutChecks.validate")(function* (
    target: CheckoutTarget,
    afterId: string,
  ) {
    const after = yield* load(target, afterId);
    if (!after.baselineId) return yield* invalid();
    const baseline = yield* load(target, after.baselineId);
    if (!comparable({ baseline, after })) return yield* invalid();
    yield* checkCaptures(baseline);
    yield* checkCaptures(after);
    const current = yield* inspect(target);
    if (
      current.revision !== after.revision ||
      current.worktreeId !== after.worktreeId ||
      after.diff !== current.diff
    )
      return yield* invalid("stale");
    const validity: CheckoutValidity = after.failed ? "failed" : "verified";
    if (validity === "verified" && current.condition !== corrected) return yield* invalid();
    return { validity, evidence: { baseline, after } };
  });
  const invalidate = Effect.fn("CheckoutChecks.invalidate")(
    function* (target: CheckoutTarget, afterId: string) {
      yield* sql`UPDATE checkout_runs SET invalidated=1 WHERE job_id=${target.jobId} AND id=${afterId}`;
    },
    Effect.mapError(CheckoutError.wrap("invalid_evidence")),
  );
  const review = Effect.fn("CheckoutChecks.review")(function* (
    target: CheckoutTarget,
    afterId: string,
  ) {
    const result = yield* Effect.result(validate(target, afterId));
    if (result._tag === "Success") return result.success;
    const validity: CheckoutValidity =
      result.failure.code === "capture_unavailable" ? "unavailable" : "stale";
    yield* invalidate(target, afterId);
    return { validity, evidence: null };
  });
  const capture = Effect.fn("CheckoutChecks.capture")(function* (
    target: CheckoutTarget,
    afterId: string,
    side: "baseline" | "after",
    subtotal: CheckoutSubtotal,
  ) {
    const result = yield* validate(target, afterId);
    return yield* readCapture(result.evidence[side], subtotal);
  });
  const rerun = Effect.fn("CheckoutChecks.rerun")(function* (
    target: CheckoutTarget,
    baselineId: string,
    authorize?: Effect.Effect<void, CheckoutError>,
  ) {
    return yield* execute(target, yield* load(target, baselineId), authorize);
  });
  const tryCase = Effect.fn("CheckoutChecks.tryCase")(
    function* (target: CheckoutTarget, afterId: string, subtotal: CheckoutSubtotal) {
      const {
        evidence: { baseline, after },
      } = yield* validate(target, afterId);
      const before = yield* readCapture(baseline, subtotal);
      const source = yield* inspect(target);
      if (source.revision !== after.revision) return yield* invalid("stale");
      const live = yield* Browser.probe(source.html);
      const row = live.summary.observations.find((value) => value.subtotalCents === subtotal);
      const now = row && live.captures.get(row.captureId);
      if (
        !now ||
        row.totalCents !==
          after.observations.find((value) => value.subtotalCents === subtotal)?.totalCents ||
        live.summary.browserVersion !== after.browserVersion
      )
        return yield* invalid("inconsistent");
      yield* validate(target, afterId);
      return { before, now };
    },
    Effect.mapError(CheckoutError.wrap("invalid_evidence")),
  );
  return {
    browserReady: Effect.scoped(Browser.launch().pipe(Effect.asVoid)),
    prepare: workspace.prepare,
    tryCase,
    preflight: workspace.preflight,
    preparationSetup: workspace.preparationSetup,
    baseline: (target: CheckoutTarget, authorize?: Effect.Effect<void, CheckoutError>) =>
      execute(target, null, authorize),
    repair,
    rerun,
    review,
    capture,
    invalidate,
  };
});
