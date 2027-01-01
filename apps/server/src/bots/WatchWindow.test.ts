import { assert, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as Store from "./ProjectWatchStore.ts";
import { nextReportAt } from "./MorningWindows.ts";
import { record } from "./watch.testkit.ts";
import { endsAt, makeWindow, nextStep } from "./WatchWindow.ts";

const { plan } = record;
const stamp = (time: string) => "2026-12-28T" + time + ":00.000Z";
const at = (time: string) => TestClock.setTime(Date.parse(stamp(time)));
const before = { passed: false, revision: "f".repeat(64), checkedAt: stamp("15:30") };

const setup = Effect.gen(function* () {
  const store = yield* Store.make;
  const current = store.read(plan.id);
  const initial = yield* store.save(record);
  const calls: string[] = [];
  const advance = makeWindow({
    store,
    authorize: () => Effect.void,
    checks: {
      baseline: (root) =>
        Effect.sync(() => {
          calls.push(root);
          return { baseSha: "a".repeat(40), identity: "b".repeat(64), before };
        }),
    },
    brief: {
      scoped: (ids, guard) =>
        Effect.gen(function* () {
          yield* guard;
          calls.push(...ids);
          return {
            observedAt: stamp("16:00"),
            total: 1,
            working: 3,
            unavailable: [],
            items: [
              {
                projectId: plan.projectId,
                threadId: ThreadId.make("worker"),
                title: "Do not copy this",
                reason: "approval" as const,
                updatedAt: stamp("15:58"),
              },
            ],
          };
        }),
    },
  });
  return { store, initial, current, calls, advance };
});

it.effect("reserves one file check and one brief, then retains links without thread titles", () =>
  Effect.gen(function* () {
    const { advance, current, calls, initial } = yield* setup;
    yield* at("15:29");
    yield* advance(initial);
    assert.isEmpty(calls);
    yield* at("15:30");
    yield* advance(initial);
    yield* advance(yield* current);
    assert.isNull((yield* current).report);
    yield* at("16:00");
    yield* advance(yield* current);
    yield* advance(yield* current);
    assert.deepEqual(calls, [plan.workspaceRoot, plan.projectId]);
    assert.deepEqual((yield* current).report, {
      day: "2026-12-28",
      file: before,
      deliveredAt: stamp("16:00"),
      activity: {
        total: 1,
        working: 3,
        items: [{ threadId: ThreadId.make("worker"), reason: "approval" }],
      },
    });
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("a late wake reads project activity once, without a late file check", () =>
  Effect.gen(function* () {
    const { advance, initial, current, calls } = yield* setup;
    yield* at("15:50");
    yield* advance(initial);
    yield* at("19:00");
    yield* advance(yield* current);
    assert.deepEqual(calls, [plan.projectId]);
    assert.strictEqual((yield* current).report?.file, "missed");
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("a host restart during delivery reports an interruption instead of reading twice", () =>
  Effect.gen(function* () {
    const { advance, initial, store, current, calls } = yield* setup;
    yield* at("16:10");
    const restart = yield* store.save({
      ...initial,
      slot: { day: "2026-12-28", phase: "delivering", file: "interrupted" },
    });
    yield* advance(restart);
    assert.isEmpty(calls);
    assert.isNull((yield* current).report?.activity);
    assert.strictEqual((yield* current).slot?.phase, "delivered");
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it("waits until 7:30 local time across both clock changes and after a late opt-in", () => {
  for (const [now, wake] of [
    ["2026-03-07T18:00Z", "2026-03-08T14:30Z"],
    ["2026-10-31T18:00Z", "2026-11-01T15:30Z"],
  ] as const) {
    const activeSince = DateTime.formatIso(DateTime.makeUnsafe(now));
    const action = nextStep(
      { ...record, plan: { ...plan, activeSince, timeZone: "America/Los_Angeles" } },
      DateTime.makeUnsafe(now),
    );
    assert.deepEqual(action, { type: "wait", until: Date.parse(wake) });
  }
});

it("an unconfirmed preview expires before an activated assignment", () => {
  const pending = { ...plan, state: "review" as const };
  const atDeadline = DateTime.makeUnsafe(plan.reviewUntil);
  assert.strictEqual(endsAt(pending), DateTime.toEpochMillis(atDeadline));
  assert.deepEqual(nextStep({ ...record, plan: pending }, atDeadline), { type: "expire" });
  assert.strictEqual(endsAt(plan), Date.parse(plan.expiresAt));
});

it("keeps the 8 AM report on host time across both clock changes and long sleeps", () => {
  const active = {
    ...plan,
    state: "active" as const,
    activeSince: "2026-03-01T00:00:00Z",
    expiresAt: "2026-12-31T00:00:00Z",
  };
  for (const [instant, expected] of [
    ["2026-03-07T17:00:00Z", "2026-03-08T15:00:00.000Z"],
    ["2026-10-31T17:00:00Z", "2026-11-01T16:00:00.000Z"],
  ] as const) {
    const at = DateTime.makeUnsafe(instant);
    const day = { day: instant.slice(0, 10), delivered: true };
    assert.strictEqual(nextReportAt(active, at, day), expected);
    assert.strictEqual(nextReportAt({ ...active, activeSince: instant }, at), expected);
    assert.isUndefined(nextReportAt({ ...active, expiresAt: expected }, at, day));
    assert.isUndefined(nextReportAt(active, at, { day: "2026-12-28", delivered: false }));
  }
  const woke = DateTime.makeUnsafe("2026-03-09T23:45:00Z");
  assert.strictEqual(
    nextReportAt(active, woke, { day: "2026-03-05", delivered: true }),
    "2026-03-09T15:00:00.000Z",
  );
  assert.isUndefined(nextReportAt({ ...active, state: "paused" }, woke));
});
