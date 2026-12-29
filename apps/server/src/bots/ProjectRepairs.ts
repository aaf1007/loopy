import {
  BotError,
  type AuthEnvironmentScope,
  type BotDirectory,
  type BotSummary,
  clientRpcRequiredScopes,
  WS_METHODS,
  repairRunActive,
  ThreadId,
  type FixLocation,
  type ProjectRepair,
  type RepairAction,
  type RepairItem,
  type RepairReceipt,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { denied } from "./checkout/FixAuthority.ts";
import { conflict } from "./checkout/FixStore.ts";
import type * as Authority from "./RepairAuthority.ts";
import { fileTest, keptCheck } from "./LearnedNotes.ts";
import type * as Checks from "./ProjectChecks.ts";
import * as Store from "./RepairStore.ts";
import type * as Worker from "./RepairWorker.ts";

const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));

type Summary = NonNullable<BotSummary["repair"]>;

function summary({ job, status }: RepairItem, at: string): Summary["status"] | null {
  if (job.phase === "restricted" || job.phase === "dismissed") return null;
  if (job.phase === "pending") return job.expiresAt > at ? "approval" : "expired";
  if (job.phase === "starting") return "working";
  if (job.phase === "interrupted") return "interrupted";
  if (status === "waiting") return "waiting";
  if (repairRunActive(status)) return "working";
  if (status === "completed") {
    if (!job.lastCheck) return "repairDone";
    return job.lastCheck.passed ? "filePassed" : "fileFailed";
  }
  return status === "failed" ? "repairFailed" : "stopped";
}

function rank(status: Summary["status"]) {
  if (status === "approval" || status === "waiting") return 0;
  return status === "working" ? 1 : 2;
}

function byHome(rows: readonly RepairItem[], at: string) {
  const result = new Map<string, { revision: number; repair: Summary }>();
  for (const item of rows) {
    const { job } = item;
    if (job.phase === "restricted" || job.origin.kind !== "home") continue;
    const status = summary(item, at);
    if (!status) continue;
    const { id, revision } = job.origin;
    const prior = result.get(id);
    if (prior && rank(prior.repair.status) <= rank(status)) continue;
    result.set(id, {
      revision,
      repair: { status, updatedAt: job.lastCheck?.checkedAt ?? job.createdAt },
    });
  }
  return result;
}

export const make = Effect.fn("ProjectRepairs.make")(function* ({
  authority,
  checks,
  worker,
}: {
  authority: Pick<
    Effect.Success<typeof Authority.make>,
    "access" | "visible" | "conditions" | "changes"
  >;
  checks: Effect.Success<typeof Checks.make>;
  worker: Effect.Success<typeof Worker.make>;
}) {
  const jobs = yield* Store.make;
  const scope = yield* Effect.scope;
  const random = yield* SecureRandom.SecureRandom;
  const lock = yield* Semaphore.make(1);

  const valid = Effect.fn("ProjectRepairs.valid")(function* (job: ProjectRepair) {
    const permission = yield* authority.access(job);
    if (
      permission.workspaceRoot !== job.workspaceRoot ||
      permission.providerRevision !== job.providerRevision ||
      permission.workerName !== job.workerName ||
      permission.projectTitle !== job.projectTitle ||
      job.expiresAt <= (yield* now)
    )
      return yield* denied();
  });

  const confirm = Effect.fn("ProjectRepairs.confirm")(function* (job: ProjectRepair) {
    yield* valid(job);
    const base = yield* checks.baseline(job.workspaceRoot, job.check);
    if (
      base.baseSha !== job.baseSha ||
      base.identity !== job.identity ||
      base.before?.revision !== job.before?.revision
    )
      return yield* conflict();
  });

  // A provider may have accepted the message just before the connection dropped. Never send it a second time.
  const reconcile = Effect.fn("ProjectRepairs.reconcile")(function* (job: ProjectRepair) {
    const run = yield* worker.current(job).pipe(Effect.option);
    const next: ProjectRepair =
      run._tag === "Some"
        ? { ...job, phase: "launched", runId: run.value.id }
        : { ...job, phase: "interrupted", threadId: null };
    yield* jobs.save(next, "starting");
  });
  for (const job of yield* jobs.starting) yield* reconcile(job);

  const dispatch = Effect.fn("ProjectRepairs.dispatch")(function* (start: ProjectRepair) {
    const worktreePath = yield* worker.prepare(start);
    yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const job = yield* jobs.save({ ...start, worktreePath }, "starting");
        if (job.check) {
          const snapshot = yield* checks.verify({
            ...job,
            worktreePath,
            jobId: job.id,
            check: job.check,
          });
          if (snapshot.revision !== job.before?.revision) return yield* conflict();
        }
        const runId = yield* worker.start(job, valid(job));
        yield* jobs.save({ ...job, runId, phase: "launched" }, "starting");
      }),
    );
  });

  const approve = Effect.fn("ProjectRepairs.approve")(function* (job: ProjectRepair) {
    if (job.phase !== "pending") return yield* conflict();
    yield* confirm(job);
    const start = yield* jobs.save(
      { ...job, phase: "starting", threadId: ThreadId.make("repair-" + job.id) },
      "pending",
    );
    yield* dispatch(start).pipe(
      Effect.catchCause(() =>
        Effect.gen(function* () {
          const current = yield* jobs.get(job.id);
          if (current.phase === "starting") yield* reconcile(current);
        }),
      ),
      Effect.forkIn(scope),
    );
  }, Effect.uninterruptible);

  const verify = Effect.fn("ProjectRepairs.verify")(function* (job: ProjectRepair) {
    if (!job.check || !job.worktreePath || job.phase !== "launched") return yield* conflict();
    const run = yield* worker.current(job);
    if (run.restricted || run.status !== "completed") return yield* conflict();
    const observation = yield* checks.verify({
      ...job,
      jobId: job.id,
      worktreePath: job.worktreePath,
      check: job.check,
    });
    yield* authority.visible(job);
    if ((yield* worker.current(job)).restricted) return yield* denied();
    return observation;
  });

  /** Kept repairs whose file still has the exact contents the user kept. */
  const kept = Effect.fn("ProjectRepairs.kept")(function* (botId: string) {
    const refs = yield* Effect.forEach(
      yield* jobs.kept(botId),
      (job) =>
        Effect.gen(function* () {
          const { revision, passed } = yield* verify(job);
          const { id: jobId, projectId, baseSha, conditions } = job;
          if (!job.check || !job.kept || !conditions) return null;
          if (!passed || revision !== job.kept.revision) return null;
          const passedAt = job.kept.checkedAt;
          const test = fileTest(job.check);
          return keptCheck({
            kind: "file",
            test,
            jobId,
            projectId,
            baseSha,
            revision,
            passedAt,
            conditions,
          });
        }).pipe(Effect.orElseSucceed(() => null)),
      { concurrency: 2 },
    );
    return refs.filter((ref) => ref !== null);
  });
  /** The file check behind a saved note. The note itself never holds the matched text. */
  const source = Effect.fn("ProjectRepairs.source")(function* (jobId: string, test: string) {
    const { check } = yield* jobs.get(jobId);
    return check && fileTest(check) === test ? check : null;
  });

  const action = Effect.fn("ProjectRepairs.action")(function* (
    input: RepairAction,
  ): Effect.fn.Return<RepairReceipt, BotError> {
    if (input.action === "propose") {
      const request = input.request;
      const access = yield* authority.access(request);
      const base = yield* checks.baseline(access.workspaceRoot, request.check);
      if (base.before?.passed)
        return yield* new BotError({
          code: "invalid",
          message: "The selected file already passes. Check the expected text.",
        });
      const at = yield* DateTime.now;
      const createdAt = DateTime.formatIso(at);
      const pending = (yield* jobs.at(request.origin)).find((j) => j.phase === "pending");
      if (
        pending &&
        (pending.expiresAt <= createdAt || (yield* Effect.isFailure(authority.visible(pending))))
      )
        yield* jobs.save({ ...pending, phase: "dismissed" }, "pending");
      const id = yield* random.uuidV4();
      yield* jobs.save(
        {
          ...request,
          ...access,
          ...base,
          id,
          phase: "pending",
          createdAt,
          expiresAt: DateTime.formatIso(DateTime.add(at, { minutes: 10 })),
          worktreePath: null,
          threadId: null,
          runId: null,
        },
        null,
      );
      return { id };
    }
    const { id } = input;
    const job = yield* jobs.get(id);
    if (job.phase === "dismissed") return yield* conflict();
    // A supervisor still needs to interrupt the exact original run after access to its contents changes.
    if (input.action !== "stop") yield* authority.visible(job);
    if (input.action === "approve") {
      yield* approve(job);
    } else if (input.action === "stop") {
      yield* lock.withPermits(1)(
        Effect.gen(function* () {
          const current = yield* jobs.get(id);
          if (current.phase === "starting")
            yield* jobs.save({ ...current, phase: "interrupted", threadId: null }, "starting");
          else if (current.phase === "launched") yield* worker.stop(current);
          else return yield* conflict();
        }),
      );
    } else if (input.action === "dismiss") {
      if (
        job.phase === "starting" ||
        (job.phase === "launched" && repairRunActive((yield* worker.current(job)).status))
      )
        return yield* conflict();
      yield* jobs.save({ ...job, phase: "dismissed" }, job.phase);
    } else {
      // Read first, so a change during the check cannot pass for the conditions it ran under.
      const conditions = yield* authority.conditions(job);
      const observation = yield* verify(job);
      yield* lock.withPermits(1)(
        Effect.gen(function* () {
          const { kept, conditions: _conditions, ...current } = yield* jobs.get(id);
          if (current.lastCheck && current.lastCheck.checkedAt > observation.checkedAt)
            return yield* conflict();
          // Rechecking the kept version is a fresh pass. Another version needs a new decision.
          const keep =
            observation.passed &&
            (input.action === "keep" || kept?.revision === observation.revision);
          yield* jobs.save(
            {
              ...current,
              lastCheck: observation,
              ...(keep ? { kept: observation, ...conditions } : {}),
            },
            "launched",
          );
        }),
      );
      return { id, observation };
    }
    return { id };
  });

  const view = Effect.fn("ProjectRepairs.view")(function* (
    job: ProjectRepair,
  ): Effect.fn.Return<RepairItem, BotError> {
    const run = job.phase === "launched" ? yield* worker.current(job) : null;
    const status = run?.status ?? null;
    if (run?.restricted || (yield* Effect.isFailure(authority.visible(job)))) {
      if (job.phase !== "starting" && (!status || !repairRunActive(status))) return yield* denied();
      return { job: { phase: "restricted", id: job.id, createdAt: job.createdAt }, status };
    }
    const {
      identity: _identity,
      providerRevision: _providerRevision,
      conditions: _conditions,
      ...visible
    } = job;
    return { job: visible, status };
  });
  const observe = (records: readonly ProjectRepair[]) => {
    if (!records.length) return Stream.make([] as RepairItem[]);
    return Stream.merge(
      Stream.make(undefined),
      Stream.merge(authority.changes, worker.changes(records)),
    ).pipe(
      Stream.mapEffect(() =>
        Effect.forEach(records, (job) => view(job).pipe(Effect.orElseSucceed(() => null)), {
          concurrency: 2,
        }),
      ),
      Stream.map((rows) => rows.filter((item) => item !== null)),
    );
  };
  const feed = (location: FixLocation) => jobs.observe(location).pipe(Stream.switchMap(observe));

  const directory = (
    source: Stream.Stream<BotDirectory, BotError>,
    scopes: readonly AuthEnvironmentScope[],
  ) => {
    const required = clientRpcRequiredScopes(WS_METHODS.repairFeed, {});
    if (!required.every((scope) => scopes.includes(scope))) return source;
    const statuses = jobs.homes.pipe(
      Stream.switchMap(observe),
      Stream.switchMap((rows) => {
        const times = rows
          .flatMap(({ job }) => (job.phase === "pending" ? [Date.parse(job.expiresAt)] : []))
          .sort((a, b) => a - b);
        return Stream.fromIterable([0, ...new Set(times)]).pipe(
          Stream.mapEffect((deadline) =>
            Effect.gen(function* () {
              const remaining = deadline - DateTime.toEpochMillis(yield* DateTime.now);
              if (remaining > 0) yield* Effect.sleep(remaining);
              return byHome(rows, yield* now);
            }),
          ),
        );
      }),
      Stream.changesWith((a, b) => JSON.stringify([...a]) === JSON.stringify([...b])),
      Stream.catch(() => Stream.make(new Map<string, { revision: number; repair: Summary }>())),
    );
    return Stream.zipLatestWith(source, statuses, (data, byId) => {
      if (!byId.size) return data;
      return {
        ...data,
        bots: data.bots.map((bot) => {
          const next = byId.get(bot.id);
          return bot.enabled && next?.revision === bot.revision
            ? { ...bot, repair: next.repair }
            : bot;
        }),
      };
    });
  };
  return { action, feed, directory, kept, keptChanges: jobs.keptChanges, source };
});
