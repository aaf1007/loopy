import {
  type BotError,
  type FixLocation,
  type ProjectWatch,
  type ProjectWatchAction,
  type ProjectWatchSnapshot,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import type * as Brief from "./BotBrief.ts";
import type * as Authority from "./RepairAuthority.ts";
import type * as Checks from "./ProjectChecks.ts";
import { denied } from "./checkout/FixAuthority.ts";
import { conflict } from "./checkout/FixStore.ts";
import * as Store from "./ProjectWatchStore.ts";
import { endsAt, makeWindow, nextStep } from "./WatchWindow.ts";

const now = DateTime.now.pipe(Effect.map(DateTime.toEpochMillis));

export const make = Effect.fn("ProjectWatches.make")(function* ({
  authority,
  brief,
  checks,
}: {
  authority: Pick<Effect.Success<typeof Authority.make>, "scope" | "changes">;
  brief: Pick<Effect.Success<typeof Brief.make>, "scoped">;
  checks: Pick<Effect.Success<typeof Checks.make>, "baseline">;
}) {
  const store = yield* Store.make;
  const random = yield* SecureRandom.SecureRandom;
  const wake = yield* Queue.dropping<void>(1);
  let running: { id: string; stop: Deferred.Deferred<void> } | null = null;
  const notify = Effect.fn("ProjectWatches.notify")(function* (id: string) {
    if (running?.id === id) yield* Deferred.succeed(running.stop, undefined);
    yield* Queue.offer(wake, undefined);
  });
  const authorize = Effect.fn("ProjectWatches.authorize")(function* (plan: ProjectWatch) {
    const grant = yield* authority.scope(plan.owner, plan.projectId);
    if (grant.workspaceRoot !== plan.workspaceRoot || grant.projectTitle !== plan.projectTitle)
      return yield* denied();
  });
  const advance = makeWindow({ store, authorize, brief, checks });

  const review = Effect.fn("ProjectWatches.review")(function* (
    input: Extract<ProjectWatchAction, { action: "review" }>,
  ) {
    const { owner, projectId, check, timeZone } = input;
    if (owner.kind === "draft") return yield* denied();
    yield* DateTime.zoneMakeNamedEffect(timeZone).pipe(Effect.mapError(denied));
    const project = yield* authority.scope(owner, projectId);
    const at = yield* DateTime.now;
    const plan: ProjectWatch = {
      ...project,
      owner,
      projectId,
      check,
      timeZone,
      id: yield* random.uuidV4(),
      revision: 1,
      state: "review",
      activeSince: DateTime.formatIso(at),
      reviewUntil: DateTime.formatIso(DateTime.add(at, { minutes: 10 })),
      expiresAt: DateTime.formatIso(DateTime.add(at, { hours: 168 })),
    };
    yield* store.save({ version: 0, plan, slot: null, report: null });
    return plan.id;
  });

  const decide = Effect.fn("ProjectWatches.decide")(function* (
    input: Exclude<ProjectWatchAction, { action: "review" }>,
  ) {
    const { id, revision, action } = input;
    if (action === "confirm" || action === "resume") {
      const { plan } = yield* store.read(id);
      if (plan.revision !== revision) return yield* conflict();
      yield* authorize(plan);
    }
    yield* store.transaction(
      Effect.gen(function* () {
        const current = yield* store.read(id);
        const { plan } = current;
        if (plan.revision !== revision) return yield* conflict();
        if (action === "revoke") return yield* store.remove(current);
        const at = yield* DateTime.now;
        const required = { pause: "active", confirm: "review", resume: "paused" }[action];
        if (plan.state !== required || endsAt(plan) <= DateTime.toEpochMillis(at))
          return yield* conflict();
        const updated: ProjectWatch = {
          ...plan,
          revision: revision + 1,
          state: action === "pause" ? "paused" : "active",
          activeSince: DateTime.formatIso(at),
        };
        // Keep the consumed day across pause/resume, without resurrecting an old report.
        const slot = current.slot && {
          ...current.slot,
          phase: "delivered" as const,
          file: "none" as const,
        };
        yield* store.save({ ...current, plan: updated, report: null, slot });
      }),
    );
    return id;
  });
  const action = Effect.fn("ProjectWatches.action")((input: ProjectWatchAction) =>
    (input.action === "review" ? review(input) : decide(input)).pipe(
      Effect.flatMap((id) =>
        input.action === "pause" || input.action === "revoke"
          ? notify(id)
          : Queue.offer(wake, undefined).pipe(Effect.asVoid),
      ),
      Effect.uninterruptible,
    ),
  );

  const ended = Effect.fn("ProjectWatches.ended")(function* (plan: ProjectWatch) {
    if (plan.state === "expired" || plan.state === "unavailable") return plan.state;
    if ((yield* now) >= endsAt(plan)) return "expired" as const;
    if (yield* Effect.isFailure(authorize(plan))) return "unavailable" as const;
    return null;
  });
  const snapshot = Effect.fn("ProjectWatches.snapshot")(function* (
    record: Store.WatchRecord | null,
  ): Effect.fn.Return<ProjectWatchSnapshot, BotError> {
    if (!record) return { kind: "empty" };
    const { plan, report } = record;
    const reason = yield* ended(plan);
    if (reason) return { kind: "ended", id: plan.id, revision: plan.revision, reason };
    return { kind: "watch", plan, report };
  });
  const feed = (owner: FixLocation) => store.observe(owner).pipe(Stream.mapEffect(snapshot));
  const reconcile = Effect.fn("ProjectWatches.reconcile")(function* (record: Store.WatchRecord) {
    const { plan } = record;
    const state = yield* ended(plan);
    if (!state) return false;
    yield* store.save({
      ...record,
      plan: { ...plan, state, revision: plan.revision + 1 },
      slot: null,
      report: null,
    });
    yield* notify(plan.id);
    return true;
  });

  // One host owns this clock, even when every client disconnects. No work or timer when idle.
  const cycle = Effect.gen(function* () {
    const records = yield* store.pending;
    if (!records.length) return yield* Queue.take(wake);
    let until = Infinity;
    for (const record of records) {
      const step = nextStep(record, yield* DateTime.now);
      if (step.type === "expire") {
        yield* reconcile(record);
        continue;
      }
      if (step.type === "wait") {
        until = Math.min(step.until, until);
        continue;
      }
      const stop = yield* Deferred.make<void>();
      running = { id: record.plan.id, stop };
      yield* Effect.raceFirst(advance(record), Deferred.await(stop)).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            running = null;
          }),
        ),
        Effect.catch(() =>
          store.read(record.plan.id).pipe(Effect.flatMap(reconcile), Effect.ignore),
        ),
      );
      // Recompute after I/O; another grant may now be due.
      return;
    }
    const wait = Math.min(60_000, until - (yield* now));
    if (wait > 0) yield* Queue.take(wake).pipe(Effect.timeoutOption(wait));
  });
  const check = Effect.gen(function* () {
    for (const record of yield* store.pending) yield* reconcile(record).pipe(Effect.ignore);
  });
  yield* store.assigned.pipe(
    Stream.changes,
    Stream.switchMap((assigned) =>
      assigned ? Stream.merge(Stream.make(undefined), authority.changes) : Stream.empty,
    ),
    Stream.runForEach(() => check),
    Effect.retry({ schedule: Schedule.spaced("30 seconds") }),
    Effect.forkScoped,
  );
  yield* cycle.pipe(
    Effect.catch(() => Effect.sleep("30 seconds")),
    Effect.forever,
    Effect.forkScoped,
  );
  return { action, feed };
});
