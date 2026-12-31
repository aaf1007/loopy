import {
  acceptsWorkRevision,
  BotError,
  type ApprovalDevice,
  type AuthEnvironmentScope,
  type BotDirectory,
  type BotSummary,
  clientRpcRequiredScopes,
  WS_METHODS,
  repairJobStatus,
  repairRunActive,
  ThreadId,
  type RepairLocation,
  type ProjectRepair,
  type RepairAction,
  type RepairItem,
  RepairProposal,
  type RepairReceipt,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as Struct from "effect/Struct";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { denied } from "./checkout/FixAuthority.ts";
import { conflict } from "./checkout/FixStore.ts";
import type * as Authority from "./RepairAuthority.ts";
import { fileTest, keptCheck } from "./LearnedNotes.ts";
import type * as Checks from "./ProjectChecks.ts";
import * as Store from "./RepairStore.ts";
import type * as Worker from "./RepairWorker.ts";

const now = DateTime.now.pipe(Effect.map(DateTime.formatIso));
const readBackoff = Schedule.exponential("1 second").pipe(
  Schedule.modifyDelay(({ duration }) =>
    Effect.succeed(Duration.min(duration, Duration.seconds(30))),
  ),
);

type Summary = NonNullable<BotSummary["repair"]>;

function rank(status: Summary["status"]) {
  if (status === "approval" || status === "waiting") return 0;
  return status === "working" ? 1 : 2;
}

function byHome(rows: readonly RepairItem[], at: string) {
  const result = new Map<string, { revision: number; repair: Summary }>();
  for (const item of rows) {
    const { job } = item;
    if (job.phase === "restricted" || job.origin.kind !== "home") continue;
    const status = repairJobStatus(item, { expired: job.expiresAt <= at });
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
  const reconcile = Effect.fn("ProjectRepairs.reconcile")(function* (id: string) {
    const job = yield* jobs.get(id);
    if (job.phase !== "starting") return job;
    // Only this host's live preflight proves that dispatch hasn't begun. A persisted
    // starting row alone may already belong to a running worker.
    const run = jobs.preparing.has(id) ? null : yield* worker.current(job);
    return yield* jobs.save(
      run
        ? { ...job, phase: "launched", runId: run.id }
        : { ...job, phase: "interrupted", threadId: null },
      "starting",
      job.threadId,
    );
  });
  const recover = (id: string) => jobs.withLock(id, reconcile(id)).pipe(Effect.retry(readBackoff));
  for (const id of yield* jobs.startingIds) {
    if (!jobs.preparing.has(id)) yield* recover(id).pipe(Effect.forkIn(scope));
  }

  const dispatch = Effect.fn("ProjectRepairs.dispatch")(function* (start: ProjectRepair) {
    jobs.preparing.add(start.id);
    const worktreePath = yield* worker.prepare(start);
    yield* jobs.withLock(
      start.id,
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
        jobs.preparing.delete(job.id);
        const runId = yield* worker.start(job, valid(job));
        yield* jobs.save({ ...job, runId, phase: "launched" }, "starting");
      }),
    );
  });

  const approve = Effect.fn("ProjectRepairs.approve")(function* (
    job: ProjectRepair,
    approvedByDevice?: ApprovalDevice,
  ) {
    if (job.phase !== "pending") return yield* conflict();
    yield* confirm(job);
    const start = yield* jobs.save(
      {
        ...job,
        ...(approvedByDevice ? { approvedByDevice } : {}),
        phase: "starting",
        threadId: ThreadId.make("repair-" + job.id),
      },
      "pending",
    );
    yield* dispatch(start).pipe(
      Effect.catchCause(() => recover(job.id)),
      Effect.ensuring(Effect.sync(() => jobs.preparing.delete(job.id))),
      Effect.forkIn(scope, { startImmediately: true }),
    );
  }, Effect.uninterruptible);

  const verify = Effect.fn("ProjectRepairs.verify")(function* (job: ProjectRepair) {
    if (!job.check || !job.worktreePath || job.phase !== "launched") return yield* conflict();
    const run = yield* worker.current(job);
    if (!run || run.restricted || run.status !== "completed") return yield* conflict();
    const observation = yield* checks.verify({
      ...job,
      jobId: job.id,
      worktreePath: job.worktreePath,
      check: job.check,
    });
    yield* authority.visible(job);
    const confirmed = yield* worker.current(job);
    if (!confirmed || confirmed.restricted || confirmed.status !== "completed")
      return yield* denied();
    return observation;
  });

  /** Kept repairs whose file still has the exact contents the user kept. */
  const kept = Effect.fn("ProjectRepairs.kept")(function* (botId: string, onlyJobId?: string) {
    const refs = yield* Effect.forEach(
      (yield* jobs.kept(botId)).filter((job) => !onlyJobId || job.id === onlyJobId),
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
    device?: ApprovalDevice,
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
          ...Struct.pick(request, Struct.keys(RepairProposal.fields)),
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
      yield* approve(job, device);
    } else if (input.action === "stop") {
      yield* jobs.withLock(
        id,
        Effect.gen(function* () {
          const current = yield* reconcile(id);
          if (current.phase === "launched") return yield* worker.stop(current);
          if (job.phase !== "starting" || current.phase !== "interrupted") return yield* conflict();
        }),
      );
    } else if (input.action === "dismiss") {
      if (job.phase === "starting") return yield* conflict();
      if (job.phase === "launched") {
        const run = yield* worker.current(job);
        if (!run || repairRunActive(run.status)) return yield* conflict();
      }
      yield* jobs.save({ ...job, phase: "dismissed" }, job.phase);
    } else {
      // Read first, so a change during the check cannot pass for the conditions it ran under.
      const conditions = yield* authority.conditions(job);
      const observation = yield* verify(job);
      const refreshRequired = yield* jobs.withLock(
        id,
        Effect.gen(function* () {
          const { kept, conditions: previousConditions, ...current } = yield* jobs.get(id);
          if (current.lastCheck && current.lastCheck.checkedAt > observation.checkedAt)
            return yield* conflict();
          const keeping = input.action === "keep";
          if (
            keeping &&
            (!input.tested.passed ||
              !current.lastCheck?.passed ||
              current.lastCheck.checkedAt !== input.tested.checkedAt ||
              current.lastCheck.revision !== input.tested.revision)
          )
            return yield* conflict();
          const sameSetup = previousConditions === conditions.conditions;
          const changed =
            keeping &&
            (!sameSetup || !observation.passed || observation.revision !== input.tested.revision);
          const retained = sameSetup && kept?.revision === observation.revision;
          const decision = keeping && !changed ? observation : retained ? kept : null;
          yield* jobs.save(
            {
              ...current,
              lastCheck: observation,
              ...conditions,
              ...(observation.passed && decision ? { kept: decision } : {}),
            },
            "launched",
          );
          return changed;
        }),
      );
      // Publish what the host actually found, but never keep a revision the person hasn't seen.
      if (refreshRequired) return yield* conflict();
      return { id, observation };
    }
    return { id };
  });

  const view = Effect.fn("ProjectRepairs.view")(function* (
    job: ProjectRepair,
    historyFor: string | undefined,
  ): Effect.fn.Return<RepairItem | null> {
    const restricted = { phase: "restricted" as const, id: job.id, createdAt: job.createdAt };
    const lookup =
      job.phase === "launched" || (job.phase === "starting" && !jobs.preparing.has(job.id))
        ? yield* worker.current(job).pipe(Effect.result)
        : null;
    if (lookup?._tag === "Failure") return { job: restricted, status: null };
    const run = lookup?.success;
    const status = run?.status ?? null;
    if (run?.restricted || (yield* Effect.isFailure(authority.visible(job)))) {
      if (!repairRunActive(status) && (run || job.phase !== "starting")) {
        if (
          run &&
          job.phase === "launched" &&
          job.origin.kind === "home" &&
          job.origin.id === historyFor
        )
          return {
            job: { ...restricted, hiddenResult: run.restricted ? "worker" : "access" },
            status: null,
          };
        return null;
      }
      return { job: restricted, status };
    }
    const {
      identity: _identity,
      providerRevision: _providerRevision,
      conditions: _conditions,
      ...visible
    } = job;
    return { job: visible, status };
  });
  const observe = (records: readonly ProjectRepair[], historyFor?: string) => {
    if (!records.length) return Stream.make([] as RepairItem[]);
    return Stream.merge(
      Stream.make(undefined),
      Stream.merge(authority.changes, worker.changes(records)),
    ).pipe(
      Stream.switchMap(() =>
        Stream.fromEffectSchedule(
          Effect.forEach(records, (job) => view(job, historyFor), { concurrency: 2 }),
          readBackoff,
        ).pipe(
          Stream.takeUntil(
            (rows) =>
              !rows.some(
                (item) =>
                  item?.job.phase === "restricted" &&
                  !item.job.hiddenResult &&
                  item.status === null,
              ),
          ),
        ),
      ),
      Stream.map((rows) => rows.filter((item) => item !== null)),
    );
  };
  const feed = (location: RepairLocation) => {
    const historyFor =
      location.kind === "home" && location.restrictedHistory ? location.id : undefined;
    return jobs.observe(location).pipe(Stream.switchMap((jobs) => observe(jobs, historyFor)));
  };

  const directory = (
    source: Stream.Stream<BotDirectory, BotError>,
    scopes: readonly AuthEnvironmentScope[],
  ) => {
    const required = clientRpcRequiredScopes(WS_METHODS.repairFeed, {});
    if (!required.every((scope) => scopes.includes(scope))) return source;
    const statuses = jobs.homes.pipe(
      Stream.switchMap((records) => observe(records)),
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
          return bot.enabled && next && acceptsWorkRevision(bot, next.revision)
            ? { ...bot, repair: next.repair }
            : bot;
        }),
      };
    });
  };
  return { action, feed, directory, kept, keptChanges: jobs.keptChanges, source };
});
