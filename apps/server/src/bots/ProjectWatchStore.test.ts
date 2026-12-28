import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Sqlite from "../persistence/Sqlite.ts";
import { proposal } from "./repair.testkit.ts";
import * as Store from "./ProjectWatchStore.ts";

const record: Store.WatchRecord = {
  version: 0,
  slot: null,
  report: null,
  plan: {
    id: proposal.id,
    owner: proposal.origin,
    projectId: proposal.projectId,
    projectTitle: proposal.projectTitle,
    workspaceRoot: proposal.workspaceRoot,
    revision: 1,
    timeZone: "America/Vancouver",
    activeSince: proposal.createdAt,
    expiresAt: "2027-01-04T07:00:00.000Z",
    reviewUntil: proposal.expiresAt,
    check: { path: "cart.ts", expectation: "contains", text: "total = 50" },
    state: "active",
  },
};

it.effect(
  "only one host claims the morning and a stale completion cannot replace a new agreement",
  () =>
    Effect.gen(function* () {
      const a = yield* Store.make;
      const active = yield* a.save(record);
      const b = yield* Store.make;
      const other = {
        ...record,
        plan: { ...record.plan, id: "7cfa704d-e700-497f-be22-ecaa24b05340" },
      };
      assert.strictEqual((yield* b.save(other).pipe(Effect.flip)).code, "conflict");
      const slot = { day: "2026-12-28", phase: "prepared" as const, file: "interrupted" as const };
      const claims = yield* Effect.forEach(
        [a, b],
        (store) => store.save({ ...active, slot }).pipe(Effect.result),
        { concurrency: 2 },
      );
      assert.lengthOf(
        claims.filter((claim) => claim._tag === "Success"),
        1,
      );
      const restart = yield* Store.make;
      const current = yield* restart.read(active.plan.id);
      assert.deepEqual(current.slot, slot);
      assert.deepEqual(yield* restart.pending, [current]);
      assert.strictEqual((yield* a.remove(active).pipe(Effect.flip)).code, "conflict");
      yield* a.remove(current);
      assert.isNull(yield* b.get(active.plan.owner));
      const next = yield* b.save(other);
      assert.strictEqual((yield* a.save(current).pipe(Effect.flip)).code, "conflict");
      assert.deepEqual(yield* a.get(active.plan.owner), next);
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);
