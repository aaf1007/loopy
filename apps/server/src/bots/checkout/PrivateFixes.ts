import {
  BotError,
  clientRpcRequiredScopes,
  WS_METHODS,
  type ApprovalDevice,
  type AuthEnvironmentScope,
  type BotDirectory,
  type BotCheckoutStatus,
  fixRunning,
  fixLocationKey,
  type MorningLink,
  type FixJob,
  type FixAction,
  FixProposal,
  type FixReceipt,
  type FixLocation,
  type FixWorkRequest,
  type FixWorkItem,
  type FixResult,
  type FixTry,
  type FixPreview,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Base64 from "effect/encoding/Base64";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Struct from "effect/Struct";
import * as Fiber from "effect/Fiber";
import * as Semaphore from "effect/Semaphore";
import type { ContainedPreparation } from "../MorningWindows.ts";
import * as MorningReviews from "../MorningReviews.ts";
import * as BriefReader from "../BriefReader.ts";
import { keptCheck, type KeptCheck } from "../LearnedNotes.ts";
import * as Checks from "./CheckoutChecks.ts";
import { CheckoutError } from "./Checkout.ts";
import * as Jobs from "./FixStore.ts";
import * as Worker from "./FixWorker.ts";
import * as Authority from "./FixAuthority.ts";

const approvalMs = 10 * 60_000;
const conflict = Jobs.conflict;
const isBotError = Schema.is(BotError);
const isCheckError = Schema.is(CheckoutError);
const unavailable = () =>
  new BotError({
    code: "offline",
    message: "The checkout preview is unavailable. Run the check again.",
  });
const receipt = ({ jobId, revision }: FixJob): FixReceipt => ({ jobId, revision });
const hasResult = (job: FixJob) =>
  job.afterId !== null && ["failed", "verified", "kept", "reproduced"].includes(job.phase);
const failure = (error: unknown): FixJob["reason"] => {
  if (isCheckError(error)) {
    if (error.code === "stale" && isBotError(error.cause)) return failure(error.cause);
    switch (error.code) {
      case "browser_unavailable":
      case "capture_unavailable":
        return "browser";
      case "not_reproduced":
        return "not_reproduced";
      case "unsafe_workspace":
      case "base_changed":
      case "fixture_changed":
        return "workspace";
      case "timeout":
        return "timeout";
      default:
        return "check";
    }
  }
  if (isBotError(error)) {
    if (error.code === "unsupported") return "unsupported";
    if (error.code === "offline") return "interrupted";
    return "scope";
  }
  return "interrupted";
};

export const make = Effect.gen(function* () {
  const host = yield* makeRunner({
    authority: yield* Authority.make,
    checks: yield* Checks.make,
    worker: yield* Worker.make,
    reader: yield* BriefReader.reader,
  });
  yield* host.clock.pipe(Effect.forkScoped);
  return Struct.omit(host, ["clock"]);
});

function checkoutStatus({ job, proof }: FixResult): BotCheckoutStatus | null {
  if (job.phase === "stopping" && job.reason === "interrupted") return "failed";
  if (job.phase === "stopped" && job.reason === "interrupted") return "interrupted";
  if (fixRunning(job.phase)) return "working";
  switch (job.phase) {
    case "proposed":
      return "approval";
    case "verified":
    case "kept":
      return proof ? { passed: proof.after.passed } : "unavailable";
    case "failed":
    case "unavailable":
    case "expired":
    case "stale":
    case "stopped":
    case "reproduced":
      return job.phase;
    default:
      return null;
  }
}

type WorkerActions = Effect.Success<typeof Worker.make>;
type Preparation = {
  check: Effect.Effect<void, BotError>;
  openReview: WorkerActions["openReview"];
  cutoff: number;
};

type Proposal = FixProposal & { assignment?: MorningLink };

function sameAssignment(job: FixJob, proposal: Proposal) {
  return (
    job.assignment?.id === proposal.assignment?.id &&
    job.assignment?.revision === proposal.assignment?.revision &&
    job.assignment?.entry === proposal.assignment?.entry &&
    job.assignment?.entryRevision === proposal.assignment?.entryRevision
  );
}

export const makeRunner = Effect.fn("PrivateFixes.make")(function* ({
  authority,
  checks,
  worker,
  reader,
}: {
  authority: Effect.Success<typeof Authority.make>;
  checks: Effect.Success<typeof Checks.make>;
  worker: Omit<WorkerActions, "openReview"> & { openReview?: WorkerActions["openReview"] };
  reader: BriefReader.BriefReader;
}) {
  const scope = yield* Effect.scope;
  const jobs = yield* Jobs.make;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const running = new Map<string, Fiber.Fiber<void>>();
  const critical = yield* Semaphore.make(1);
  const clock = DateTime.now.pipe(Effect.map(DateTime.toEpochMillis));
  yield* jobs.recover;

  const requestJob = Effect.fn("PrivateFixes.requestJob")(function* (
    input: Proposal,
    preparation?: Preparation,
  ): Effect.fn.Return<FixReceipt | null, BotError> {
    const access = yield* authority.access(input, "launch");
    const { baseSha } = yield* checks
      .preflight(access.workspaceRoot)
      .pipe(Effect.mapError(Authority.unsafe));
    const now = yield* clock;
    for (const existing of yield* jobs.matching({ ...input, baseSha })) {
      if (existing.phase === "proposed" && Date.parse(existing.expiresAt) <= now) {
        yield* jobs.change(existing, { phase: "expired" });
        continue;
      }
      if (existing.phase === "proposed" && !(yield* Effect.isSuccess(grant(existing)))) {
        yield* jobs.change(existing, { phase: "expired", reason: "scope" });
        continue;
      }
      // A manual job keeps its own decision and receipt. The plan spends the slot on review.
      if (preparation) return null;
      if (
        (existing.phase === "verified" ||
          existing.phase === "kept" ||
          existing.phase === "reproduced") &&
        (yield* Effect.isSuccess(authority.check(existing, "launch")))
      ) {
        const reviewed = yield* result(existing);
        if (reviewed?.proof) {
          const visible = yield* jobs.at(input.origin);
          return receipt(
            visible[0]?.jobId === existing.jobId ? existing : yield* jobs.change(existing, {}),
          );
        }
      }
      if (existing.phase === "stopping") return yield* conflict();
      if (existing.phase === "proposed" || fixRunning(existing.phase)) {
        if (
          !sameAssignment(existing, input) ||
          existing.projectId !== input.projectId ||
          existing.worker?.id !== input.worker?.id ||
          existing.worker?.revision !== input.worker?.revision ||
          existing.access !== input.access ||
          existing.baseSha !== baseSha
        )
          return yield* conflict();
        yield* authority.check(existing, "launch");
        return receipt(existing);
      }
    }
    yield* checks.browserReady.pipe(Effect.mapError(unavailable));
    yield* authority.access(input, "launch");
    const jobId = yield* random.uuidV4();
    const createdAt = DateTime.formatIso(DateTime.makeUnsafe(now));
    if (preparation) yield* preparation.check;
    const proposal: FixJob = {
      ...Struct.pick(input, [...Struct.keys(FixProposal.fields), "assignment"]),
      ...access,
      baseSha,
      jobId,
      revision: 1,
      worktreePath: authority.worktree(jobId),
      threadId: null,
      runId: null,
      phase: preparation ? "preparing" : "proposed",
      ...(preparation ? { preparedByPlan: true as const } : {}),
      createdAt,
      updatedAt: createdAt,
      expiresAt: DateTime.formatIso(DateTime.makeUnsafe(preparation?.cutoff ?? now + approvalMs)),
      reason: null,
      baselineId: null,
      afterId: null,
    };
    if (!preparation) return receipt(yield* jobs.create(proposal));
    return yield* runPrepared(proposal, preparation);
  });
  const propose = Effect.fn("PrivateFixes.propose")(function* (input: Proposal) {
    const receipt = yield* requestJob(input);
    if (!receipt) return yield* conflict();
    return receipt;
  });
  const runner: ContainedPreparation = Effect.fn("PrivateFixes.prepareMorning")(function* ({
    agreement,
    item,
    cutoff,
    check,
  }: Parameters<ContainedPreparation>[0]) {
    const { openReview } = worker;
    if (!openReview) return yield* Authority.unsupported();
    const plan = yield* morning.current(agreement);
    if (!plan.checkoutSetup || plan.state !== "active") return yield* Authority.denied();
    const assignment = {
      ...agreement,
      ...item,
      source: { key: plan.source.key, revision: plan.source.revision },
    };
    yield* check;
    return yield* requestJob(
      { ...MorningReviews.scopeOf(plan), assignment },
      { check, cutoff, openReview },
    );
  });
  const morning = yield* MorningReviews.make({
    reader,
    authority,
    checks,
    propose,
    ...(worker.openReview ? { runner } : {}),
  });
  const grant = Effect.fn("PrivateFixes.grant")(function* (
    job: FixJob,
  ): Effect.fn.Return<void, BotError> {
    yield* authority.check(job, "launch");
    yield* morning.assertLink(job);
  });
  const assertActive = Effect.fn("PrivateFixes.assertActive")(function* (ref: FixJob) {
    const job = yield* jobs.current(ref);
    if (!fixRunning(job.phase)) return yield* conflict();
    // A user-started worker survives Stop leading. A pending launch still needs its original owner.
    if (!job.threadId || job.assignment) return yield* grant(job);
    yield* authority.check(job, "continue");
  });

  const attach = Effect.fn("PrivateFixes.attach")(function* (job: FixJob) {
    yield* assertActive(job);
    yield* authority.ensureParent;
    yield* checks.prepare(job);
    return yield* critical.withPermits(1)(
      Effect.gen(function* () {
        yield* assertActive(job);
        const created = yield* worker.start(job);
        return yield* jobs
          .change(job, { phase: "checking", ...created })
          .pipe(
            Effect.onError(() =>
              worker.stop({ ...created, revision: job.revision }).pipe(Effect.ignore),
            ),
          );
      }),
    );
  }, Effect.uninterruptible);
  const execute = Effect.fn("PrivateFixes.execute")(function* (
    initial: FixJob,
    preparation?: Preparation,
  ) {
    let job = initial;
    const active = (target: FixJob) =>
      preparation
        ? Effect.gen(function* () {
            yield* preparation.check;
            yield* authority.check(target, "launch");
            const current = yield* jobs.current(target);
            if (!fixRunning(current.phase) || !current.preparedByPlan) return yield* conflict();
          })
        : assertActive(target);
    const guard = (target: FixJob) =>
      active(target).pipe(Effect.mapError(CheckoutError.wrap("stale")));
    if (job.phase === "preparing") {
      if (preparation) {
        yield* active(job);
        yield* authority.ensureParent;
        yield* checks.prepare(job, guard(job));
        job = yield* jobs.change(job, { phase: "checking" });
      } else {
        job = yield* attach(job);
        if (!job.threadId || !job.runId) return yield* conflict();
        yield* worker.completed(job.threadId, job.runId);
      }
      yield* active(job);
      const baseline = yield* checks.baseline(
        job,
        preparation || job.assignment ? guard(job) : undefined,
      );
      job = yield* jobs.change(job, {
        baselineId: baseline.id,
        phase: job.access === "repair" ? "repairing" : "rechecking",
      });
    }
    if (!job.baselineId) return yield* conflict();
    const baselineId = job.baselineId;
    if (job.phase === "repairing") {
      if (job.access !== "repair") return yield* Authority.denied();
      yield* checks.repair(job, baselineId, guard(job)).pipe(critical.withPermits(1));
      job = yield* jobs.change(job, { phase: "rechecking" });
    }
    yield* active(job);
    const after = yield* checks.rerun(
      job,
      baselineId,
      preparation || job.assignment ? guard(job) : undefined,
    );
    const review = yield* checks.review(job, after.id);
    if (preparation) {
      const { jobId, projectId, worktreePath } = job;
      const threadId = yield* active(job).pipe(
        Effect.andThen(() => preparation.openReview({ jobId, projectId, worktreePath })),
        critical.withPermits(1),
      );
      if (threadId !== jobId) return yield* conflict();
      job = { ...job, threadId };
    }
    yield* active(job);
    yield* jobs.change(job, {
      afterId: after.id,
      lastCheck: { revision: after.revision, finishedAt: after.finishedAt },
      phase:
        job.access === "inspect" && review.validity === "failed" && after.diff === ""
          ? "reproduced"
          : review.validity,
    });
  });
  const fail = Effect.fn("PrivateFixes.fail")(function* (jobId: string, error: unknown) {
    const job = yield* jobs.read(jobId);
    if (!fixRunning(job.phase) || job.phase === "stopping") return;
    if (job.runId && !(yield* Effect.isSuccess(worker.stop(job)))) {
      yield* jobs.change(job, { phase: "stopping", reason: "interrupted" });
      return;
    }
    const reason = failure(error);
    yield* jobs.change(job, {
      phase:
        reason === "browser"
          ? "unavailable"
          : reason === "scope" || reason === "interrupted"
            ? "stopped"
            : "failed",
      reason,
    });
  }, Effect.ignore());
  const runPrepared = Effect.fn("PrivateFixes.runPrepared")(function* (
    proposal: FixJob,
    preparation: Preparation,
  ): Effect.fn.Return<FixReceipt, BotError> {
    const { jobId } = proposal;
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const job = yield* jobs.create(proposal);
        const fiber = yield* restore(execute(job, preparation)).pipe(
          Effect.catch((error) => fail(jobId, error)),
          Effect.catchCause(() => fail(jobId, null)),
          Effect.forkChild,
        );
        running.set(jobId, fiber);
        yield* restore(Fiber.await(fiber)).pipe(
          Effect.ensuring(
            Effect.gen(function* () {
              running.delete(jobId);
              yield* Fiber.interrupt(fiber);
              yield* fail(jobId, null);
            }),
          ),
        );
        const completed = yield* jobs.read(jobId);
        if (completed.phase !== "verified" || !completed.threadId || !completed.afterId)
          return yield* conflict();
        return receipt(completed);
      }),
    );
  });
  const start = Effect.fn("PrivateFixes.start")(function* (
    job: FixJob,
    phase: "preparing" | "rechecking" | "repairing",
    approvedByDevice?: ApprovalDevice,
  ) {
    // A new edit has its own authorization. A read-only recheck keeps the last approval.
    const previous =
      phase === "repairing" ? Struct.omit(job, ["approvedByDevice", "preparedByPlan"]) : job;
    const next = yield* jobs.change(previous, {
      phase,
      reason: null,
      afterId: null,
      ...(approvedByDevice ? { approvedByDevice } : {}),
    });
    const fiber = yield* execute(next).pipe(
      Effect.timeoutOrElse({
        duration: "2 minutes",
        orElse: () => Effect.fail(new CheckoutError({ code: "timeout" })),
      }),
      Effect.catch((error) => fail(job.jobId, error)),
      Effect.catchCause(() => fail(job.jobId, null)),
      Effect.ensuring(Effect.sync(() => running.delete(job.jobId))),
      Effect.forkIn(scope),
    );
    running.set(job.jobId, fiber);
    return receipt(next);
  }, Effect.uninterruptible);

  const expire = Effect.fn("PrivateFixes.expire")(function* (job: FixJob) {
    if (job.phase === "proposed" && Date.parse(job.expiresAt) <= (yield* clock))
      return yield* jobs.change(job, { phase: "expired" });
    return job;
  });
  const result = Effect.fn("PrivateFixes.result")(function* (
    job: FixJob,
  ): Effect.fn.Return<FixResult | null, BotError> {
    if (!(yield* Effect.isSuccess(authority.check(job, "view")))) return null;
    if (job.phase === "proposed" && !(yield* Effect.isSuccess(grant(job))))
      return { job: yield* jobs.change(job, { phase: "expired", reason: "scope" }), proof: null };
    if (job.afterId && hasResult(job)) {
      const { validity, evidence } = yield* checks
        .review(job, job.afterId)
        .pipe(Effect.mapError(unavailable));
      if (evidence === null) {
        const updated = yield* jobs.change(job, { phase: validity });
        return { job: updated, proof: null };
      }
      const current = yield* jobs.current(job);
      yield* authority.check(current, "view");
      return { job: current, proof: evidence };
    }
    return { job: yield* expire(job), proof: null };
  });
  /** Kept repairs whose three browser checks still match the files on disk. */
  const kept = Effect.fn("PrivateFixes.kept")(function* (botId: string, onlyJobId?: string) {
    const refs: KeptCheck[] = [];
    for (const saved of yield* jobs.kept(botId)) {
      if (onlyJobId && saved.jobId !== onlyJobId) continue;
      const current = yield* result(saved).pipe(Effect.orElseSucceed(() => null));
      if (current?.job.phase !== "kept" || current.job.access !== "repair" || !current.proof)
        continue;
      const { checkId, revision, finishedAt, baseSha } = current.proof.after;
      const { projectId, jobId, conditions } = current.job;
      if (!conditions) continue;
      refs.push(
        keptCheck({
          kind: "checkout",
          conditions,
          test: checkId,
          viewport: current.proof.after.viewport,
          passedAt: finishedAt,
          projectId,
          jobId,
          baseSha,
          revision,
        }),
      );
    }
    return refs;
  });
  const cancel = Effect.fn("PrivateFixes.cancel")(function* (job: FixJob) {
    // Approval can still be in preflight. Withdraw its exact revision before a worker can claim it.
    if (job.phase === "proposed") return receipt(yield* jobs.change(job, { phase: "dismissed" }));
    if (!fixRunning(job.phase) || (job.phase === "stopping" && job.reason === null))
      return yield* conflict();
    // Invalidate late work first. Allow an explicit retry until the interruption is acknowledged.
    const stopping = yield* jobs
      .change(job, { phase: "stopping", reason: null })
      .pipe(critical.withPermits(1));
    const fiber = running.get(job.jobId);
    if (fiber) yield* Fiber.interrupt(fiber);
    const confirmed = !stopping.runId || (yield* Effect.isSuccess(worker.stop(stopping)));
    return receipt(
      yield* jobs.change(
        stopping,
        confirmed
          ? { phase: "stopped", reason: null }
          : { phase: "stopping", reason: "interrupted" },
      ),
    );
  }, Effect.uninterruptible);
  const action = Effect.fn("PrivateFixes.action")(function* (
    input: FixAction,
    device?: ApprovalDevice,
  ): Effect.fn.Return<FixReceipt, BotError> {
    if (input.action === "propose") return yield* propose(input);
    const job = yield* jobs.current(input);
    if (input.action === "stop") return yield* cancel(job);
    if (fixRunning(job.phase) || job.phase === "dismissed") return yield* conflict();
    if (input.action === "decline" || input.action === "dismiss") {
      if (input.action === "decline" && job.phase !== "proposed") return yield* conflict();
      return receipt(yield* jobs.change(job, { phase: "dismissed" }));
    }
    if (input.action === "approve") {
      if ((yield* expire(job)).phase !== "proposed") return yield* conflict();
      yield* grant(job);
      const source = yield* checks
        .preflight(job.workspaceRoot)
        .pipe(Effect.mapError(Authority.unsafe));
      yield* checks.browserReady.pipe(Effect.mapError(unavailable));
      yield* grant(job);
      if (source.baseSha !== job.baseSha || Date.parse(job.expiresAt) <= (yield* clock))
        return yield* conflict();
      return yield* start(job, "preparing", device);
    }
    if (!job.baselineId || !job.threadId || job.phase === "stopped") return yield* conflict();
    yield* authority.check(job, "launch");
    if (input.action === "keep") {
      // Read first, so a change during the check cannot pass for the conditions it ran under.
      const conditions = yield* authority.conditions(job);
      if (job.phase !== "verified" || job.access !== "repair" || !(yield* result(job))?.proof)
        return yield* conflict();
      return receipt(yield* jobs.change(job, { phase: "kept", ...conditions }));
    }
    if (input.action === "repair" && job.access !== "repair") return yield* Authority.denied();
    yield* morning.assertLink(job);
    return input.action === "rerun"
      ? yield* start(job, "rechecking")
      : yield* start(job, "repairing", device);
  });
  const preview = Effect.fn("PrivateFixes.preview")(function* (
    input: FixTry,
  ): Effect.fn.Return<FixPreview, BotError> {
    const job = yield* jobs.current(input);
    if (job.afterId !== input.afterId || !hasResult(job)) return yield* conflict();
    yield* authority.check(job, "view");
    const images = yield* checks.tryCase(job, input.afterId, input.subtotalCents).pipe(
      Effect.tapError((error) =>
        Effect.gen(function* () {
          const reason = failure(error);
          yield* checks.invalidate(job, input.afterId);
          yield* jobs.change(job, {
            phase: reason === "browser" || reason === "timeout" ? "unavailable" : "stale",
            reason,
          });
        }),
      ),
      Effect.mapError(unavailable),
    );
    yield* authority.check(yield* jobs.current(job), "view");
    return {
      afterId: input.afterId,
      before: Base64.encode(images.before),
      now: Base64.encode(images.now),
    };
  });

  const watch = (rows: readonly FixJob[], location: FixLocation | null) => {
    const paths = new Map<string, Set<string>>();
    const unavailableJobs = new Set<string>();
    const expiry = rows
      .filter((job) => job.phase === "proposed")
      .sort((a, b) => a.expiresAt.localeCompare(b.expiresAt))[0];
    for (const job of rows) {
      if (!hasResult(job)) continue;
      for (const dir of [
        job.worktreePath,
        path.join(job.workspaceRoot, ".git", "worktrees", job.jobId),
        path.join(job.workspaceRoot, ".git"),
        path.join(job.workspaceRoot, ".git", "refs", "heads"),
      ]) {
        const ids = paths.get(dir) ?? new Set<string>();
        ids.add(job.jobId);
        paths.set(dir, ids);
      }
    }
    const watchers = [...paths].map(([dir, ids]) =>
      fs.watch(dir).pipe(
        Stream.map(() => true),
        Stream.catch(() =>
          Stream.sync(() => {
            for (const id of ids) unavailableJobs.add(id);
            return true;
          }),
        ),
      ),
    );
    const files = Stream.mergeAll(watchers, { concurrency: "unbounded" }).pipe(
      Stream.debounce("60 millis"),
    );
    const expired = expiry
      ? Stream.fromEffect(
          clock.pipe(
            Effect.flatMap((now) =>
              Effect.delay(Effect.succeed(true), Math.max(0, Date.parse(expiry.expiresAt) - now)),
            ),
          ),
        )
      : Stream.empty;
    const owners = new Map<string, FixLocation>();
    for (const row of rows) {
      if (row.assignment && (location !== null || row.phase === "proposed"))
        owners.set(fixLocationKey(row.origin), row.origin);
    }
    const assignments = [...owners.values()].map((owner) =>
      (location === null ? morning.planChanges(owner) : morning.changes(owner)).pipe(
        Stream.map(() => true),
      ),
    );
    const events = Stream.mergeAll([files, expired, ...assignments], { concurrency: "unbounded" });
    return Stream.merge(Stream.make(true), events).pipe(
      Stream.mapEffect(() =>
        Effect.gen(function* () {
          const results: FixResult[] = [];
          for (const row of rows) {
            // A sidebar subscription must never open support mail to renew an approval.
            const value = yield* (
              location === null && row.phase === "proposed"
                ? Effect.gen(function* (): Effect.fn.Return<FixResult | null, BotError> {
                    yield* authority.check(row, "launch");
                    if (row.assignment) yield* morning.activePlan(row.assignment);
                    return { job: yield* expire(row), proof: null };
                  })
                : result(row)
            ).pipe(Effect.orElseSucceed(() => null));
            if (!value) continue;
            const { assignment, ...workerJob } = value.job;
            const job =
              assignment && location?.kind === "thread" && location.threadId === workerJob.threadId
                ? workerJob
                : value.job;
            const unavailable = unavailableJobs.has(job.jobId) && value.proof !== null;
            const visible =
              unavailable ||
              job.phase === "stale" ||
              job.phase === "unavailable" ||
              job.reason === "scope"
                ? Struct.omit(job, ["approvedByDevice"])
                : job;
            const planInactive =
              assignment && location && job.baselineId
                ? !(yield* Effect.isSuccess(morning.activePlan(assignment)))
                : false;
            results.push({
              job: unavailable ? { ...visible, phase: "unavailable" } : visible,
              proof: unavailable ? null : value.proof,
              ...(planInactive ? { planInactive: true as const } : {}),
            });
          }
          return { results };
        }),
      ),
    );
  };
  const monitor = (rows: readonly FixJob[], location: FixLocation | null) =>
    Stream.merge(Stream.make(undefined), authority.changes).pipe(
      Stream.switchMap(() =>
        Stream.unwrap(
          Effect.gen(function* () {
            const visible: FixJob[] = [];
            for (const job of rows) {
              if (yield* Effect.isSuccess(authority.check(job, "view"))) visible.push(job);
            }
            return watch(visible, location);
          }),
        ),
      ),
    );

  // One status per Home on the existing directory stream. Only the two chats receive evidence.
  const directory = (
    source: Stream.Stream<BotDirectory, BotError>,
    scopes: readonly AuthEnvironmentScope[],
  ) => {
    const required = clientRpcRequiredScopes(WS_METHODS.privateFixFeed, {});
    if (!required.every((scope) => scopes.includes(scope))) return source;
    const statuses = jobs.homes.pipe(
      Stream.switchMap((rows) =>
        rows.length ? monitor(rows, null) : Stream.make({ results: [] as FixResult[] }),
      ),
      Stream.map(({ results }) =>
        results.flatMap((value) => {
          const { origin } = value.job;
          const status = checkoutStatus(value);
          return origin.kind === "home" && status
            ? [
                {
                  id: origin.id,
                  revision: origin.revision,
                  checkout: { status, updatedAt: value.job.updatedAt },
                },
              ]
            : [];
        }),
      ),
      Stream.changesWith((a, b) => JSON.stringify(a) === JSON.stringify(b)),
      Stream.catch(() => Stream.make([])),
    );
    return Stream.zipLatestWith(source, statuses, (data, items) => {
      if (!items.length) return data;
      const byId = new Map(items.map((item) => [item.id, item]));
      return {
        ...data,
        bots: data.bots.map((bot) => {
          const current = byId.get(bot.id);
          return bot.enabled && current?.revision === bot.revision
            ? { ...bot, checkout: current.checkout }
            : bot;
        }),
      };
    });
  };
  const feed = (location: FixLocation) =>
    jobs
      .observe(location)
      .pipe(
        Stream.switchMap((rows) =>
          rows.length ? monitor(rows, location) : Stream.make({ results: [] as FixResult[] }),
        ),
      );
  // A finished Replay turn can still be waiting for local checks or a decision.
  // Work gets only a thread link and what needs attention. Evidence stays in the two chats.
  const work = ({ projectId }: FixWorkRequest) =>
    jobs.projectWork(projectId).pipe(
      Stream.switchMap((jobs) => {
        if (!jobs.length) return Stream.make([] as FixWorkItem[]);
        return Stream.merge(Stream.make(undefined), authority.changes).pipe(
          Stream.mapEffect(() =>
            Effect.gen(function* () {
              const items: FixWorkItem[] = [];
              for (const job of jobs) {
                if (
                  !job.threadId ||
                  job.projectId !== projectId ||
                  !(yield* Effect.isSuccess(authority.check(job, "view")))
                )
                  continue;
                const status =
                  job.phase === "stopping" && job.reason === "interrupted"
                    ? "failed"
                    : fixRunning(job.phase)
                      ? "checking"
                      : job.phase === "failed"
                        ? "failed"
                        : job.phase === "stale" || job.phase === "unavailable"
                          ? "stale"
                          : "review";
                items.push({ threadId: job.threadId, status });
              }
              return items;
            }),
          ),
        );
      }),
    );
  return {
    clock: morning.clock,
    action,
    kept,
    keptChanges: jobs.keptChanges,
    directory,
    preview,
    feed,
    work,
    morningReview: morning.observe,
    morningDecision: morning.decide,
  };
});

export type Service = Effect.Success<typeof make>;

export const unavailableService: Service = {
  directory: (source) => source,
  kept: () => Effect.succeed([]),
  keptChanges: Stream.empty,
  action: () => Effect.fail(Authority.unsupported()),
  preview: () => Effect.fail(Authority.unsupported()),
  feed: () => Stream.fail(Authority.unsupported()),
  work: () => Stream.fail(Authority.unsupported()),
  morningReview: () => Stream.fail(Authority.unsupported()),
  morningDecision: () => Effect.fail(Authority.unsupported()),
};
