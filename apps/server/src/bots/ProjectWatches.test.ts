import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
  type BotDirectory,
  BotError,
  clientRpcRequiredScopes,
  WS_METHODS,
  type ProjectWatchAction,
  type ProjectWatchSnapshot,
  type ProjectWatch,
  ThreadId,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as Sqlite from "../persistence/Sqlite.ts";
import { denied } from "./checkout/FixAuthority.ts";
import { record } from "./watch.testkit.ts";
import * as Store from "./ProjectWatchStore.ts";
import * as Watches from "./ProjectWatches.ts";

const layer = Layer.mergeAll(Sqlite.layerMemory, NodeCrypto.layer);
const { projectId, workspaceRoot, projectTitle, owner, check } = record.plan;
const review = { action: "review", owner, projectId, check, timeZone: "UTC" } as const;
const ref = ({ id, revision }: ProjectWatch) => ({ id, revision });
const hour = (time: string) => TestClock.setTime(Date.parse("2026-12-28T" + time + ":00.000Z"));

const setup = Effect.gen(function* () {
  yield* hour("07:28");
  const changed = yield* Queue.unbounded<undefined>();
  const entered = yield* Deferred.make<void>();
  const stopped = yield* Deferred.make<void>();
  const calls: string[] = [];
  const state = { allowed: true, hold: false, offline: false, failedReads: 0 };
  const start = Watches.make({
    authority: {
      changes: Stream.fromQueue(changed),
      scope: (who, id) =>
        Effect.suspend(() => {
          assert.deepEqual(who, owner);
          assert.strictEqual(id, projectId);
          if (state.offline) {
            state.failedReads++;
            return Effect.fail(new BotError({ code: "storage", message: "Busy" }));
          }
          return state.allowed
            ? Effect.succeed({ workspaceRoot, projectTitle })
            : Effect.fail(denied());
        }),
    },
    checks: {
      baseline: (path, file) =>
        Effect.gen(function* () {
          assert.deepEqual(file, check);
          calls.push(path);
          yield* Deferred.succeed(entered, undefined);
          if (state.hold)
            return yield* Effect.never.pipe(
              Effect.onInterrupt(() => Deferred.succeed(stopped, undefined)),
            );
          return {
            identity: "a".repeat(64),
            baseSha: "a".repeat(40),
            before: {
              checkedAt: "2026-12-28T07:30:00.000Z",
              passed: false,
              revision: "a".repeat(64),
            },
          };
        }),
    },
    brief: {
      scoped: (ids, allow) =>
        Effect.gen(function* () {
          yield* allow;
          calls.push(...ids);
          return {
            working: 2,
            total: 1,
            unavailable: [],
            observedAt: "2026-12-28T08:00:00.000Z",
            items: [
              {
                projectId,
                threadId: ThreadId.make("work"),
                reason: "approval" as const,
                title: "Private",
                updatedAt: "2026-12-28T07:42:00.000Z",
              },
            ],
          };
        }),
    },
  });
  const { action, feed, bots } = yield* start;
  const snapshot = (test: (s: ProjectWatchSnapshot) => boolean = () => true) =>
    feed(owner).pipe(Stream.filter(test), Stream.runHead, Effect.map(Option.getOrThrow));
  const plan = snapshot().pipe(
    Effect.map((s) => {
      assert.ok(s.kind === "watch");
      return s.plan;
    }),
  );
  const run = (actionName: Exclude<ProjectWatchAction["action"], "review" | "dismiss">) =>
    plan.pipe(Effect.flatMap((p) => action({ ...ref(p), action: actionName })));
  const activate = Effect.gen(function* () {
    yield* action(review);
    yield* run("confirm");
  });
  const delivered = snapshot((s) => s.kind === "watch" && !!s.report);
  return {
    start,
    bots,
    snapshot,
    action,
    activate,
    calls,
    plan,
    state,
    changed,
    run,
    delivered,
    entered,
    stopped,
  };
});

it.effect("does not promise an older report after the host prepared a later day", () =>
  Effect.gen(function* () {
    const s = yield* setup;
    yield* s.activate;
    const { id } = yield* s.plan;
    const store = yield* Store.make;
    yield* store.save({
      ...(yield* store.read(id)),
      slot: { day: "2026-12-29", phase: "prepared", file: "interrupted" },
    });
    assert.isUndefined((yield* s.plan).nextReportAt);
    assert.isEmpty(s.calls);
  }).pipe(Effect.provide(layer)),
);

it.effect("uses the host's offset at each deadline, including across a clock change", () =>
  Effect.gen(function* () {
    const s = yield* setup;
    yield* TestClock.setTime(Date.parse("2027-03-12T12:00:00.000Z"));
    yield* s.action({ ...review, timeZone: "America/New_York" });
    const plan = yield* s.plan;
    assert.strictEqual(plan.hostOffsetsMs?.[plan.reviewUntil], -5 * 3_600_000);
    assert.strictEqual(plan.hostOffsetsMs?.[plan.expiresAt], -4 * 3_600_000);
    assert.isEmpty(s.calls);
  }).pipe(Effect.provide(layer)),
);

it.effect("hides a daily check during a storage failure and recovers without a new grant", () =>
  Effect.gen(function* () {
    const s = yield* setup;
    yield* s.activate;
    const accepted = yield* s.plan;
    s.state.offline = true;
    yield* Queue.offer(s.changed, undefined);
    yield* hour("07:30");
    assert.isTrue(yield* Effect.isFailure(s.snapshot()));
    assert.isAbove(s.state.failedReads, 1);
    assert.isEmpty(s.calls);
    s.state.offline = false;
    assert.deepEqual(yield* s.plan, accepted);
    yield* hour("07:31");
    yield* Deferred.await(s.entered);
    yield* hour("08:00");
    yield* s.delivered;
    assert.deepEqual(s.calls, [workspaceRoot, projectId]);
  }).pipe(Effect.provide(layer)),
);

it.effect("does no work on review, confirms once and delivers without a connected client", () =>
  Effect.gen(function* () {
    const s = yield* setup;
    yield* s.action(review);
    const created = yield* s.plan;
    assert.strictEqual(created.state, "review");
    assert.isUndefined(created.nextReportAt);
    assert.isEmpty(s.calls);
    assert.isTrue(yield* Effect.isFailure(s.action(review)));
    yield* s.run("confirm");
    assert.isTrue(yield* Effect.isFailure(s.action({ ...ref(created), action: "confirm" })));
    assert.strictEqual((yield* s.plan).nextReportAt, "2026-12-28T08:00:00.000Z");
    yield* hour("07:30");
    yield* Deferred.await(s.entered);
    yield* hour("08:00");
    const result = yield* s.delivered;
    assert.ok(result.kind === "watch");
    assert.deepEqual(s.calls, [workspaceRoot, projectId]);
    assert.strictEqual(result.report?.activity?.working, 2);
    assert.strictEqual(result.plan.nextReportAt, "2026-12-29T08:00:00.000Z");
    assert.strictEqual(result.plan.hostOffsetsMs?.[result.plan.nextReportAt!], 0);
    assert.ok(result.report && typeof result.report.file === "object");
    assert.strictEqual(result.plan.hostOffsetsMs?.[result.report.deliveredAt], 0);
    assert.strictEqual(result.plan.hostOffsetsMs?.[result.report.file.checkedAt], 0);
    assert.notInclude(JSON.stringify(result), "Private");
    yield* s.run("revoke");
    assert.deepEqual(yield* s.snapshot(), { kind: "empty" });
  }).pipe(Effect.provide(layer)),
);

it.effect.each(["pause", "revoke", "lose access"] as const)(
  "%s cancels an in-flight file check and suppresses late results",
  (decision) =>
    Effect.gen(function* () {
      const s = yield* setup;
      s.state.hold = true;
      yield* s.activate;
      yield* hour("07:30");
      yield* Deferred.await(s.entered);
      if (decision === "lose access") {
        s.state.allowed = false;
        yield* Queue.offer(s.changed, undefined);
      } else yield* s.run(decision);
      yield* Deferred.await(s.stopped);
      yield* hour("08:00");
      if (decision === "pause") {
        assert.strictEqual((yield* s.plan).state, "paused");
        assert.isUndefined((yield* s.plan).nextReportAt);
        yield* s.run("resume");
        assert.strictEqual((yield* s.plan).state, "active");
        yield* hour("08:01");
        const current = yield* s.snapshot();
        assert.ok(current.kind === "watch" && current.report === null);
        assert.strictEqual(current.plan.nextReportAt, "2026-12-29T08:00:00.000Z");
      } else {
        const result = yield* s.snapshot();
        assert.strictEqual(result.kind, decision === "revoke" ? "empty" : "ended");
        assert.notInclude(JSON.stringify(result), workspaceRoot);
      }
      assert.deepEqual(s.calls, [workspaceRoot]);
    }).pipe(Effect.provide(layer)),
);

it.effect("bounds a stalled read, releases the brief and does not retry", () =>
  Effect.gen(function* () {
    const s = yield* setup;
    s.state.hold = true;
    yield* s.activate;
    yield* hour("07:30");
    yield* Deferred.await(s.entered);
    yield* TestClock.adjust("20 seconds");
    yield* Deferred.await(s.stopped);
    yield* hour("08:00");
    const current = yield* s.delivered;
    assert.ok(current.kind === "watch");
    assert.strictEqual(current.report?.file, "unavailable");
    assert.deepEqual(s.calls, [workspaceRoot, projectId]);
  }).pipe(Effect.provide(layer)),
);

it.effect("rejects invalid zones and draft owners and expires an unconfirmed agreement", () =>
  Effect.gen(function* () {
    const s = yield* setup;
    assert.isTrue(yield* Effect.isFailure(s.action({ ...review, timeZone: "Unknown/City" })));
    assert.isTrue(
      yield* Effect.isFailure(s.action({ ...review, owner: { kind: "draft", draftId: "test" } })),
    );
    yield* s.action(review);
    const pending = yield* s.plan;
    yield* hour("07:39");
    const result = yield* s.snapshot();
    assert.ok(result.kind === "ended" && result.reason === "expired");
    assert.isTrue(yield* Effect.isFailure(s.action({ ...ref(pending), action: "confirm" })));
    assert.isEmpty(s.calls);
  }).pipe(Effect.provide(layer)),
);

it.effect("recovers a stopped host, delivers once, and expires while the host is asleep", () =>
  Effect.gen(function* () {
    const { start, calls } = yield* Effect.scoped(
      Effect.gen(function* () {
        const s = yield* setup;
        s.state.hold = true;
        yield* s.activate;
        yield* hour("07:30");
        yield* Deferred.await(s.entered);
        return s;
      }),
    );
    yield* hour("08:10");
    const restart = Effect.gen(function* () {
      const host = yield* start;
      return yield* host.feed(owner).pipe(
        Stream.filter((s) => s.kind === "ended" || (s.kind === "watch" && !!s.report)),
        Stream.runHead,
        Effect.map(Option.getOrThrow),
      );
    }).pipe(Effect.scoped);
    const report = yield* restart;
    assert.ok(report.kind === "watch");
    assert.strictEqual(report.report?.file, "interrupted");
    assert.deepEqual(yield* restart, report);
    yield* TestClock.adjust("7 days");
    const ended = yield* restart;
    assert.ok(ended.kind === "ended" && ended.reason === "expired");
    assert.deepEqual(calls, [workspaceRoot, projectId]);
  }).pipe(Effect.provide(layer)),
);

it.effect("sends a scoped status without revealing the check, and drops it after revocation", () =>
  Effect.gen(function* () {
    const s = yield* setup;
    assert.ok(owner.kind === "home");
    const directory: BotDirectory = {
      bots: [
        {
          id: owner.id,
          revision: owner.revision,
          enabled: true,
          name: "Loopy",
          avatar: "Sunny",
          needsReview: false,
          toolCount: 0,
          homeThreadId: null,
          modelSelection: null,
          pending: 0,
        },
      ],
      connectors: [],
    };
    const scopes = clientRpcRequiredScopes(WS_METHODS.watchProject, {});
    const current = (rights = scopes, revision = 1) =>
      s
        .bots(
          Stream.succeed({
            ...directory,
            bots: directory.bots.map((bot) => ({ ...bot, revision })),
          }).pipe(Stream.concat(Stream.never)),
          rights,
        )
        .pipe(
          Stream.runHead,
          Effect.map(Option.getOrThrow),
          Effect.map((data) => data.bots[0]?.dailyCheck),
        );
    yield* s.action(review);
    assert.strictEqual((yield* current())?.status, "dailyReview");
    assert.isUndefined(yield* current([]));
    assert.isUndefined(yield* current(scopes, 2));
    yield* s.run("confirm");
    assert.strictEqual((yield* current())?.status, "dailyActive");
    yield* hour("08:00");
    const result = yield* s.delivered;
    assert.ok(result.kind === "watch");
    assert.deepEqual(yield* current(), {
      status: "dailyAttention",
      updatedAt: result.report?.deliveredAt,
    });
    yield* s.run("pause");
    assert.strictEqual((yield* current())?.status, "dailyPaused");
    yield* s.run("revoke");
    assert.isUndefined(yield* current());
  }).pipe(Effect.provide(layer)),
);

it.effect("accepts one review and one approval across clients with the same starting state", () =>
  Effect.gen(function* () {
    const s = yield* setup;
    const race = (input: ProjectWatchAction) =>
      Effect.forEach([0, 1], () => Effect.isSuccess(s.action(input)), { concurrency: 2 });
    yield* hour("07:55");
    assert.sameMembers(yield* race(review), [true, false]);
    const approved = { action: "confirm", ...ref(yield* s.plan) } as const;
    assert.sameMembers(yield* race(approved), [true, false]);
    assert.strictEqual((yield* s.plan).revision, 2);
    assert.isEmpty(s.calls);
    yield* hour("08:00");
    const morning = yield* s.delivered;
    assert.ok(morning.kind === "watch");
    assert.strictEqual(morning.report?.file, "missed");
    yield* hour("07:30");
    yield* hour("08:30");
    assert.deepEqual(yield* s.snapshot(), morning);
    assert.deepEqual(s.calls, [projectId]);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "never lets an expired or stale approval resume a paused assignment or its replacement",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.activate;
      const active = ref(yield* s.plan);
      yield* s.run("pause");
      yield* s.run("resume");
      assert.isTrue(yield* Effect.isFailure(s.action({ ...active, action: "pause" })));
      yield* s.run("pause");
      const paused = ref(yield* s.plan);
      yield* TestClock.adjust("7 days");
      assert.isTrue(yield* Effect.isFailure(s.action({ ...paused, action: "resume" })));
      const ended = yield* s.snapshot();
      assert.ok(ended.kind === "ended" && ended.reason === "expired");
      yield* s.action({ action: "revoke", id: ended.id, revision: ended.revision });
      yield* s.action(review);
      const replacement = yield* s.plan;
      assert.notEqual(replacement.id, active.id);
      assert.isTrue(yield* Effect.isFailure(s.action({ ...paused, action: "resume" })));
      assert.strictEqual((yield* s.plan).state, "review");
      assert.isEmpty(s.calls);
    }).pipe(Effect.provide(layer)),
);

it.effect("dismiss removes only the displayed report and keeps tomorrow's check", () =>
  Effect.gen(function* () {
    const s = yield* setup;
    yield* s.activate;
    yield* hour("08:00");
    const first = yield* s.delivered;
    assert.ok(first.kind === "watch" && first.report);
    const dismiss = {
      action: "dismiss",
      ...ref(first.plan),
      deliveredAt: first.report.deliveredAt,
    } as const;
    yield* s.action(dismiss);
    const cleared = yield* s.snapshot();
    assert.ok(cleared.kind === "watch" && !cleared.report && cleared.plan.state === "active");
    yield* TestClock.adjust("1 day");
    const next = yield* s.delivered;
    assert.ok(next.kind === "watch" && next.report);
    assert.notEqual(next.report.day, first.report.day);
    assert.isTrue(yield* Effect.isFailure(s.action(dismiss)));
    assert.deepEqual(yield* s.snapshot(), next);
    assert.deepEqual(s.calls, [workspaceRoot, projectId, workspaceRoot, projectId]);
  }).pipe(Effect.provide(layer)),
);
