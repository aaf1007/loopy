import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
  clientRpcRequiredScopes,
  WS_METHODS,
  type BotSummary,
  type WeekdayBrief,
  type WeekdayChange,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as Sqlite from "../persistence/Sqlite.ts";
import { BotService } from "./BotService.ts";
import { denied } from "./checkout/FixAuthority.ts";
import { plan, weekday } from "./weekday.testkit.ts";
import * as Briefs from "./WeekdayBriefs.ts";
import * as Store from "./WeekdayStore.ts";

const { id, revision, timeZone, hour, sources, projectIds, nextAt } = plan;
const save = {
  action: "save",
  id,
  revision,
  timeZone,
  hour,
  sources,
  projectIds,
  version: null,
} satisfies WeekdayChange;
const layer = Layer.mergeAll(
  Sqlite.layerMemory,
  NodeCrypto.layer,
  Layer.mock(BotService)({
    requireRevision: (input) =>
      input.revision === revision ? Effect.undefined : Effect.fail(denied()),
  }),
);
const due = Date.parse(nextAt);
const setup = Effect.fn("test.weekday")(function* (seed?: WeekdayBrief, offset = -10000) {
  yield* TestClock.setTime(due + offset);
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO bot_profiles(id,revision,profile_json) VALUES (${id},1,'{}')`;
  if (seed) yield* (yield* Store.make).save(null, seed);
  const changed = yield* Queue.unbounded<void>();
  const entered = yield* Deferred.make<void>();
  const stopped = yield* Deferred.make<void>();
  const state = { allowed: true, reads: 0, hold: false, zone: timeZone };
  const start = Briefs.make({
    zone: () => state.zone,
    changes: Stream.fromQueue(changed),
    sources: {
      verify: () =>
        Effect.suspend(() => (state.allowed ? Effect.succeed([]) : Effect.fail(denied()))),
      read: (_, current) =>
        Effect.gen(function* () {
          yield* current;
          state.reads++;
          yield* Deferred.succeed(entered, undefined);
          if (state.hold)
            return yield* Effect.never.pipe(
              Effect.onInterrupt(() => Deferred.succeed(stopped, undefined)),
            );
          return { state: "ready" as const, mail: 3 };
        }),
    },
  });
  const { feed, change, directory } = yield* start;
  const snapshot = (predicate: (brief: WeekdayBrief | null) => boolean = () => true) =>
    feed({ id }).pipe(
      Stream.filter((view) => predicate(view.brief)),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
      Effect.map((view) => view.brief),
    );
  const wait = (predicate: (brief: WeekdayBrief) => boolean) =>
    snapshot((b) => !!b && predicate(b)).pipe(Effect.map((b) => b!));
  return { state, snapshot, wait, start, change, entered, stopped, changed, directory };
});

it.effect(
  "reserves one weekday, publishes without subscribers and never redelivers a dismissed receipt",
  () =>
    Effect.gen(function* () {
      const s = yield* setup();
      assert.isNull(yield* s.snapshot());
      yield* s.change(save);
      const active = yield* s.wait((b) => b.plan.state === "active");
      assert.strictEqual(active.plan.nextAt, nextAt);
      assert.strictEqual(s.state.reads, 0);
      assert.strictEqual((yield* s.change(save).pipe(Effect.flip)).code, "conflict");
      yield* TestClock.setTime(due);
      yield* Deferred.await(s.entered);
      const report = yield* s.wait((b) => b.receipt?.state === "ready");
      assert.deepEqual(report.receipt, {
        state: "ready",
        updatedAt: nextAt,
        dueAt: nextAt,
        mail: 3,
      });
      assert.strictEqual(report.plan.nextAt, "2027-01-01T16:00:00.000Z");
      const dismiss = {
        action: "dismiss" as const,
        id,
        version: active.plan.version,
        dueAt: nextAt,
      };
      assert.strictEqual(
        (yield* s.change({ ...dismiss, dueAt: report.plan.nextAt }).pipe(Effect.flip)).code,
        "conflict",
      );
      yield* s.change(dismiss);
      assert.isNull((yield* s.snapshot())!.receipt);
      yield* TestClock.adjust("1 minute");
      assert.strictEqual(s.state.reads, 1);
    }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect.each(["pause", "remove", "revoke"] as const)(
  "cancels an in-flight read on %s without publishing",
  (action) =>
    Effect.gen(function* () {
      const s = yield* setup();
      s.state.hold = true;
      yield* s.change(save);
      const version = (yield* s.snapshot())!.plan.version;
      yield* TestClock.setTime(due);
      yield* Deferred.await(s.entered);
      assert.strictEqual((yield* s.snapshot())?.receipt?.state, "running");
      if (action === "revoke") {
        s.state.allowed = false;
        yield* Queue.offer(s.changed, undefined);
      } else yield* s.change({ action, id, version });
      yield* Deferred.await(s.stopped);
      const next = yield* s.snapshot();
      if (action === "remove") assert.isNull(next);
      else {
        assert.strictEqual(next?.plan.state, action === "pause" ? "paused" : "blocked");
        assert.notStrictEqual(next?.plan.version, version);
        assert.isNull(next?.receipt);
      }
      assert.strictEqual(
        (yield* s.change({ ...save, version }).pipe(Effect.flip)).code,
        "conflict",
      );
      assert.strictEqual(s.state.reads, 1);
    }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect(
  "restarts with a missed receipt after a long sleep and advances without backfilling",
  () =>
    Effect.gen(function* () {
      const s = yield* setup(weekday, 4 * 86_400_000);
      const report = yield* s.wait((b) => b.receipt?.state === "missed");
      assert.strictEqual(report.receipt?.dueAt, nextAt);
      assert.strictEqual(report.plan.nextAt, "2027-01-05T16:00:00.000Z");
      assert.strictEqual(s.state.reads, 0);
    }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("never repeats a read that was active at a crash", () =>
  Effect.gen(function* () {
    const s = yield* setup(
      {
        plan: { ...plan, nextAt: "2027-01-01T16:00:00.000Z" },
        receipt: { state: "running", dueAt: nextAt, updatedAt: nextAt },
      },
      130_000,
    );
    const report = yield* s.wait((b) => b.receipt?.state === "interrupted");
    assert.strictEqual(report.receipt?.dueAt, nextAt);
    assert.strictEqual(s.state.reads, 0);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect(
  "does not activate an old profile or silently move the approved hour to a different zone",
  () =>
    Effect.gen(function* () {
      const s = yield* setup();
      yield* s.change({ ...save, revision: 2 }).pipe(Effect.flip);
      yield* s.change({ ...save, timeZone: "UTC" }).pipe(Effect.flip);
      assert.isNull(yield* s.snapshot());
      yield* s.change(save);
      s.state.zone = "Europe/Paris";
      const blocked = yield* s.snapshot();
      assert.strictEqual(blocked?.plan.state, "blocked");
      assert.isNull(blocked?.receipt);
      yield* TestClock.setTime(due);
      assert.strictEqual(s.state.reads, 0);
    }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("bounds an unresponsive read and does not retry it", () =>
  Effect.gen(function* () {
    const s = yield* setup();
    s.state.hold = true;
    yield* s.change(save);
    yield* TestClock.setTime(due);
    yield* Deferred.await(s.entered);
    yield* TestClock.adjust("60 seconds");
    yield* Deferred.await(s.stopped);
    yield* s.wait((b) => b.receipt?.state === "failed");
    assert.strictEqual(s.state.reads, 1);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("requires current consent to resume and keeps rapid edits from another device", () =>
  Effect.gen(function* () {
    const s = yield* setup();
    yield* s.change(save);
    const first = (yield* s.snapshot())!;
    yield* s.change({ action: "pause", id, version: first.plan.version });
    const paused = (yield* s.snapshot())!;
    s.state.allowed = false;
    const resume = { ...save, version: paused.plan.version };
    assert.strictEqual((yield* s.change(resume).pipe(Effect.flip)).code, "denied");
    assert.strictEqual((yield* s.snapshot())?.plan.state, "paused");
    s.state.allowed = true;
    yield* s.change({ ...resume, hour: 9 });
    const active = (yield* s.snapshot())!;
    assert.strictEqual(active.plan.state, "active");
    assert.notStrictEqual(active.plan.version, first.plan.version);
    assert.strictEqual((yield* s.change(resume).pipe(Effect.flip)).code, "conflict");
    assert.strictEqual(active.plan.nextAt, "2026-12-31T17:00:00.000Z");
    yield* TestClock.setTime(due);
    assert.strictEqual(s.state.reads, 0);
    assert.strictEqual((yield* s.snapshot())?.receipt, null);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("after a short sleep two host instances can only claim the same brief once", () =>
  Effect.gen(function* () {
    const s = yield* setup(weekday, 20 * 60_000);
    yield* s.start;
    yield* Deferred.await(s.entered);
    yield* TestClock.adjust("1 minute");
    const db = yield* Store.make;
    assert.strictEqual((yield* db.get(id))?.receipt?.state, "ready");
    assert.strictEqual(s.state.reads, 1);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect(
  "shares just the weekday status with authorized lists and clears it after dismissal",
  () =>
    Effect.gen(function* () {
      const s = yield* setup();
      const scopes = clientRpcRequiredScopes(WS_METHODS.botsWeekday, {});
      const bot: BotSummary = {
        id,
        revision,
        enabled: true,
        name: "Loopy",
        avatar: "Sunny",
        needsReview: false,
        toolCount: 0,
        homeThreadId: null,
        modelSelection: null,
        pending: 0,
      };
      const current = (rights = scopes, patch: Partial<BotSummary> = {}) =>
        s
          .directory(
            Stream.succeed({ bots: [{ ...bot, ...patch }], connectors: [] }).pipe(
              Stream.concat(Stream.never),
            ),
            rights,
          )
          .pipe(
            Stream.runHead,
            Effect.map(Option.getOrThrow),
            Effect.map((data) => data.bots[0]?.weekday),
          );
      yield* s.change(save);
      assert.isUndefined(yield* current());
      yield* TestClock.setTime(due);
      const report = yield* s.wait((b) => b.receipt?.state === "ready");
      const expected = { status: "briefReady", updatedAt: nextAt };
      assert.deepEqual(yield* current(), expected);
      for (const scope of scopes)
        assert.isUndefined(yield* current(scopes.filter((item) => item !== scope)));
      for (const patch of [
        { id: "other" },
        { enabled: false },
        { kind: "coding" },
        { revision: revision + 1 },
      ] as const)
        assert.isUndefined(yield* current(scopes, patch));
      assert.deepEqual(
        yield* current(scopes, { revision: revision + 1, workRevision: revision }),
        expected,
      );
      yield* s.change({ action: "dismiss", id, version: report.plan.version, dueAt: nextAt });
      assert.isUndefined(yield* current());
      s.state.allowed = false;
      yield* Queue.offer(s.changed, undefined);
      const blocked = yield* s.wait((b) => b.plan.blockedAt !== undefined);
      assert.deepEqual(yield* current(), {
        status: "briefBlocked",
        updatedAt: blocked.plan.blockedAt,
      });
      yield* s.change({ action: "remove", id, version: blocked.plan.version });
      assert.isUndefined(yield* current());
      assert.strictEqual(s.state.reads, 1);
    }).pipe(Effect.scoped, Effect.provide(layer)),
);
