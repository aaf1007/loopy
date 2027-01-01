import {
  BotError,
  MorningReview,
  fixLocationKey,
  type FixLocation,
  type FixJob,
  type FixProposal,
  type FixReceipt,
  type MorningDecision,
  type MorningSnapshot,
  type MorningLink,
  type BriefSourceRef,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as Struct from "effect/Struct";
import { hash } from "./checkout/Checkout.ts";
import { checkId } from "./checkout/CheckoutBrowser.ts";
import type { BriefReader } from "./BriefReader.ts";
import * as MorningWindows from "./MorningWindows.ts";
import { draftsFor } from "./BriefApps.ts";
import { hostOffsets } from "./HostTimes.ts";
import { readMorning, reviewSources } from "./MorningReport.ts";
import { conflict } from "./checkout/FixStore.ts";
import { denied, unsafe, type make as makeAuthority } from "./checkout/FixAuthority.ts";
import type { make as makeChecks } from "./checkout/CheckoutChecks.ts";

const encode = Schema.encodeEffect(Schema.fromJsonString(MorningReview));
const decode = Schema.decodeEffect(Schema.fromJsonString(MorningReview));
const isBotError = Schema.is(BotError);
const mapError = (e: unknown) =>
  isBotError(e)
    ? e
    : new BotError({ code: "storage", message: "Check your morning review and try again." });
const empty: MorningSnapshot = { plan: null, report: null };
export const scopeOf = (plan: MorningReview): FixProposal => ({
  origin: plan.owner,
  projectId: plan.projectId,
  source: "support",
  guest: true,
  worker: null,
  access: "repair",
});
const key = (ref: FixLocation) => ["morning:" + fixLocationKey(ref)];
const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));
const nextState = (
  action: "confirm" | "pause" | "resume" | "revoke" | "end",
  state: MorningReview["state"],
): MorningReview["state"] | null => {
  if (action === "revoke") return "revoked";
  if (action === "end") return "ended";
  if ((action === "confirm" && state === "review") || (action === "resume" && state === "paused"))
    return "active";
  if (action === "pause" && state === "active") return "paused";
  return null;
};

export const make = Effect.fn("MorningReviews.make")(function* ({
  reader,
  authority,
  checks,
  propose,
  runner,
}: {
  reader: BriefReader;
  runner?: MorningWindows.ContainedPreparation;
  authority: Pick<Effect.Success<typeof makeAuthority>, "access" | "changes" | "verifyOwner">;
  checks: Pick<
    Effect.Success<typeof makeChecks>,
    "preflight" | "preparationSetup" | "browserReady"
  >;
  propose: (
    input: FixProposal & { assignment: MorningLink },
  ) => Effect.Effect<FixReceipt, BotError>;
}) {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const updates = yield* Reactivity.make;
  const get = Effect.fn("MorningReviews.get")(function* (owner: FixLocation) {
    const [row] = yield* sql<{
      plan: string;
      report: string | null;
    }>`SELECT plan,report FROM morning_reviews
      WHERE owner=${fixLocationKey(owner)} AND state IN ('review','active','paused')`;
    return row ? { plan: yield* decode(row.plan), observedAt: row.report } : null;
  }, Effect.mapError(mapError));
  const check = Effect.fn("MorningReviews.check")(function* (plan: MorningReview) {
    if (plan.expiresAt <= (yield* nowIso)) return yield* denied();
    const scope = yield* authority.access(scopeOf(plan), "launch");
    if (scope.workspaceRoot !== plan.workspaceRoot) return yield* denied();
    yield* reviewSources(reader, plan.calendar ? [plan.source, plan.calendar] : [plan.source]);
  });
  const current = Effect.fn("MorningReviews.current")(function* (ref: {
    id: string;
    revision: number;
  }) {
    const [row] = yield* sql<{
      plan: string;
    }>`SELECT plan FROM morning_reviews WHERE id=${ref.id} AND revision=${ref.revision} AND state IN ('review','active','paused')`;
    if (!row) return yield* conflict();
    return yield* decode(row.plan);
  }, Effect.mapError(mapError));
  const write = Effect.fn("MorningReviews.write")(function* (
    plan: MorningReview,
    observedAt: string | null,
  ) {
    const value = yield* encode(plan);
    const rows =
      plan.revision === 1
        ? yield* sql`INSERT INTO morning_reviews(id,owner,revision,state,plan) VALUES (${plan.id},${fixLocationKey(plan.owner)},1,${plan.state},${value}) ON CONFLICT DO NOTHING RETURNING id`
        : yield* sql`UPDATE morning_reviews SET plan=${value},revision=${plan.revision},state=${plan.state},report=${observedAt}
            WHERE id=${plan.id} AND revision=${plan.revision - 1} RETURNING id`;
    if (!rows.length) return yield* conflict();
    yield* sql.afterCommit(updates.invalidate(key(plan.owner)));
    if (plan.checkoutSetup) yield* sql.afterCommit(windows.changed);
  }, Effect.mapError(mapError));
  const checkoutSetup = Effect.fn("MorningReviews.checkoutSetup")(function* (
    project: Pick<MorningReview, "workspaceRoot" | "baseSha">,
  ) {
    const setup = yield* checks
      .preparationSetup(project.workspaceRoot)
      .pipe(Effect.mapError(unsafe));
    if (setup.baseSha !== project.baseSha) return yield* unsafe();
    return hash([setup.identity, setup.baseSha, checkId, "morning-guest-v1"].join("\0"));
  });
  const validateProject = Effect.fn("MorningReviews.validateProject")(function* (
    plan: MorningReview,
  ) {
    if (plan.checkoutSetup) {
      if (plan.checkoutSetup !== (yield* checkoutSetup(plan))) return yield* conflict();
      return;
    }
    const base = yield* checks.preflight(plan.workspaceRoot).pipe(Effect.mapError(unsafe));
    if (base.baseSha !== plan.baseSha) return yield* unsafe();
  });
  const review = Effect.fn("MorningReviews.review")(function* (
    input: Extract<MorningDecision, { action: "review" }>,
  ) {
    const { owner, projectId, timeZone } = input;
    if (owner.kind === "draft" || (owner.kind === "thread" && owner.leadRevision === null))
      return yield* denied();
    yield* DateTime.zoneMakeNamedEffect(timeZone).pipe(Effect.mapError(denied));
    const previous = (yield* get(owner))?.plan;
    // The same Home or Lead must end its old agreement even after an edit.
    if (
      previous &&
      previous.expiresAt > (yield* nowIso) &&
      (previous.state !== "review" || (yield* Effect.isSuccess(check(previous))))
    ) {
      return yield* conflict();
    }
    const access = yield* reader.access;
    const find = (ref: BriefSourceRef) =>
      access.sources.find(
        (source) => source.key === ref.key && source.revision === ref.revision && source.sample,
      );
    const source = find(input.source);
    const calendar = input.calendar ? find(input.calendar) : null;
    if (!source || source.kind !== "mail" || (input.calendar && calendar?.kind !== "calendar"))
      return yield* denied();
    const { projectTitle, workspaceRoot } = yield* authority.access(
      { origin: owner, projectId, worker: null, source: "support", guest: true, access: "repair" },
      "launch",
    );
    const { baseSha } = yield* checks.preflight(workspaceRoot).pipe(Effect.mapError(unsafe));
    const offered = runner
      ? yield* checkoutSetup({ workspaceRoot, baseSha }).pipe(
          Effect.tap(() => checks.browserReady),
          Effect.orElseSucceed(() => undefined),
        )
      : undefined;
    const id = yield* random.uuidV4();
    const expiresAt = DateTime.formatIso(DateTime.add(yield* DateTime.now, { minutes: 10 }));
    const plan: MorningReview = {
      owner,
      projectId,
      id,
      timeZone,
      revision: 1,
      state: "review",
      ...(offered ? { checkoutSetup: offered } : {}),
      expiresAt,
      source,
      calendar: calendar ?? null,
      projectTitle,
      workspaceRoot,
      baseSha,
    };
    yield* check(plan);
    yield* sql.withTransaction(
      Effect.gen(function* () {
        if (previous) {
          yield* write({ ...previous, state: "revoked", revision: previous.revision + 1 }, null);
          yield* windows.interrupt(previous.id);
        }
        yield* write(plan, null);
      }),
    );
  });
  const reportFor = (plan: MorningReview, at: DateTime.Utc) =>
    readMorning(
      reader,
      plan,
      at,
      Effect.gen(function* () {
        const latest = yield* current(plan);
        if (latest.state !== "active" || latest.expiresAt <= (yield* nowIso))
          return yield* denied();
        const scope = yield* authority.access(scopeOf(latest), "launch");
        if (scope.workspaceRoot !== latest.workspaceRoot) return yield* denied();
        yield* current(plan);
      }),
    );
  const activePlan = Effect.fn("MorningReviews.activePlan")(function* (link: MorningLink) {
    const plan = yield* current(link);
    if (
      plan.state !== "active" ||
      plan.expiresAt <= (yield* nowIso) ||
      plan.source.key !== link.source.key ||
      plan.source.revision !== link.source.revision
    )
      return yield* denied();
    return plan;
  });
  const allowed = Effect.fn("MorningReviews.allowed")(function* (link: MorningLink) {
    const plan = yield* activePlan(link);
    yield* check(plan);
    yield* validateProject(plan);
    const report = yield* reportFor(plan, yield* DateTime.now);
    if (
      !report.items.some(
        (item) =>
          item.eligible && item.entry === link.entry && item.entryRevision === link.entryRevision,
      )
    )
      return yield* denied();
    return yield* current(link);
  });
  const assertLink = Effect.fn("MorningReviews.assertLink")(function* (job: FixJob) {
    if (!job.assignment) {
      if (job.source === "support") return yield* denied();
      return;
    }
    const plan = yield* allowed(job.assignment);
    if (
      plan.projectId !== job.projectId ||
      plan.baseSha !== job.baseSha ||
      fixLocationKey(plan.owner) !== fixLocationKey(job.origin)
    )
      return yield* denied();
  });
  const windows = yield* MorningWindows.make({
    current,
    onChange: (plan) => updates.invalidate(key(plan.owner)),
    eligible: (plan) => Effect.andThen(check(plan), validateProject(plan)),
    report: (plan) => Effect.flatMap(DateTime.now, (at) => reportFor(plan, at)),
    ...(runner ? { runner } : {}),
  });
  yield* windows.recover;
  const decide = Effect.fn("MorningReviews.decide")(function* (input: MorningDecision) {
    if (input.action === "review") return yield* review(input);
    const plan = yield* current(input);
    const { action } = input;
    if (action === "propose") {
      const { id, revision, entry, entryRevision } = input;
      const assignment = {
        id,
        revision,
        entry,
        entryRevision,
        source: { key: plan.source.key, revision: plan.source.revision },
      };
      yield* allowed(assignment);
      yield* propose({ ...scopeOf(plan), assignment });
      return;
    }
    if (action === "read") {
      if (plan.state !== "active") return yield* denied();
      yield* check(plan);
      yield* windows.advance(input);
      const report = yield* reportFor(plan, yield* DateTime.now);
      yield* check(plan);
      const rows =
        yield* sql`UPDATE morning_reviews SET report=${report.observedAt} WHERE id=${plan.id} AND revision=${plan.revision} RETURNING id`;
      if (!rows.length) return yield* conflict();
      return yield* sql.afterCommit(updates.invalidate(key(plan.owner)));
    }
    const state = nextState(action, plan.state);
    if (!state) return yield* conflict();
    const next: MorningReview =
      action === "confirm" && !input.checkoutSetup ? Struct.omit(plan, ["checkoutSetup"]) : plan;
    if (state === "active") {
      if (input.checkoutSetup !== next.checkoutSetup || (next.checkoutSetup && !runner))
        return yield* conflict();
      yield* check(next);
      yield* validateProject(next);
      if (next.checkoutSetup) yield* checks.browserReady.pipe(Effect.mapError(unsafe));
      if (plan.expiresAt <= (yield* nowIso)) return yield* denied();
    }
    const activation =
      state === "active" && next.checkoutSetup ? { activeSince: yield* nowIso } : {};
    const expiresAt =
      action === "confirm"
        ? DateTime.formatIso(DateTime.add(yield* DateTime.now, { days: 7 }))
        : plan.expiresAt;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* write(
          { ...next, ...activation, state, expiresAt, revision: plan.revision + 1 },
          null,
        );
        if (state !== "active") yield* windows.interrupt(plan.id);
      }),
    );
  }, Effect.mapError(mapError));
  const expire = (plan: MorningReview) =>
    Stream.fromEffect(
      DateTime.now.pipe(
        Effect.flatMap((now) =>
          Effect.delay(
            Effect.void,
            Math.max(0, Date.parse(plan.expiresAt) - DateTime.toEpochMillis(now)),
          ),
        ),
      ),
    );
  const controlsOnly = Effect.fn("MorningReviews.controlsOnly")(
    function* (plan: MorningReview) {
      const { id, revision, state } = plan;
      if (state !== "active" && state !== "paused") return empty;
      // Only the redacted control goes to the current owner. The grant stays at its original revision.
      const owner = yield* authority.verifyOwner(scopeOf(plan), "controls");
      yield* current(plan);
      if (plan.expiresAt <= (yield* nowIso)) return empty;
      return { ...empty, restricted: { id, revision, state, owner } } satisfies MorningSnapshot;
    },
    Effect.orElseSucceed(() => empty),
  );
  const observe = (owner: FixLocation) =>
    updates.stream(key(owner), get(owner)).pipe(
      Stream.switchMap((row) => {
        if (!row) return Stream.make(empty);
        const { plan: saved, observedAt } = row;
        const refresh = Effect.gen(function* (): Effect.fn.Return<MorningSnapshot, BotError> {
          yield* check(saved);
          const nextReportAt = yield* windows.nextReport(saved);
          const plan = nextReportAt ? { ...saved, nextReportAt } : saved;
          if (!observedAt || plan.state !== "active") {
            yield* current(plan);
            return { plan, report: null };
          }
          const at = DateTime.makeUnsafe(observedAt);
          const data = yield* reportFor(plan, at);
          const slot = yield* windows.read(
            plan.id,
            MorningWindows.windowFor(at, plan.timeZone).day,
          );
          const report = {
            ...data,
            ...(slot?.status === "interrupted" || slot?.status === "missed"
              ? { preparation: slot.status }
              : {}),
          };
          if (report.brief && plan.owner.kind === "home") {
            const { drafts } = yield* draftsFor(reader, plan.owner.id, plan.source, {
              known: report.brief.entries,
            }).pipe(Effect.provideService(SqlClient.SqlClient, sql), Effect.mapError(mapError));
            yield* current(plan);
            yield* check(plan);
            if ((yield* reader.access).version !== report.sourceVersion) return yield* denied();
            return { plan, report: { ...report, brief: { ...report.brief, drafts } } };
          }
          yield* current(plan);
          return { plan, report };
        }).pipe(Effect.catch(() => controlsOnly(saved)));
        return Stream.merge(Stream.merge(authority.changes, reader.changes), expire(saved)).pipe(
          Stream.mapEffect(() => refresh),
        );
      }),
      Stream.map((snapshot): MorningSnapshot => {
        const { plan, report } = snapshot;
        if (!plan) return snapshot;
        const times = report
          ? [
              report.observedAt,
              ...report.meetings.map((meeting) => meeting.at),
              ...report.items.map((item) => item.due),
            ]
          : [];
        return {
          plan: {
            ...plan,
            hostOffsetsMs: hostOffsets(plan.timeZone, [
              plan.expiresAt,
              plan.nextReportAt,
              ...times,
            ]),
          },
          report,
        };
      }),
    );
  const planChanges = (owner: FixLocation) =>
    updates.stream(key(owner), get(owner)).pipe(
      Stream.switchMap((row) =>
        row?.plan.state === "active"
          ? Stream.concat(Stream.make(row), expire(row.plan).pipe(Stream.map(() => null)))
          : Stream.make(row),
      ),
      Stream.drop(1),
    );
  const changes = (owner: FixLocation) =>
    Stream.merge(planChanges(owner), reader.changes.pipe(Stream.drop(1)));
  return {
    decide,
    observe,
    changes,
    planChanges,
    assertLink,
    activePlan,
    windows,
    current,
    clock: windows.clock,
  };
});
