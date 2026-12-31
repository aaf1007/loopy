import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as Sqlite from "../persistence/Sqlite.ts";
import { weekday, plan } from "./weekday.testkit.ts";
import * as Store from "./WeekdayStore.ts";

it.effect(
  "claims a weekday once and rejects stale results across a restart, pause or recreation",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO bot_profiles(id,revision,profile_json) VALUES (${plan.id},1,'{}')`;
      const a = yield* Store.make;
      const b = yield* Store.make;
      assert.isNull(yield* a.get(plan.id));
      const saved = yield* a.save(null, weekday);
      assert.strictEqual((yield* b.save(null, weekday).pipe(Effect.flip)).code, "conflict");
      const running = { state: "running" as const, dueAt: plan.nextAt, updatedAt: plan.nextAt };
      const claims = yield* Effect.forEach(
        [a, b],
        (store) => store.save(saved, { plan, receipt: running }).pipe(Effect.result),
        { concurrency: 2 },
      );
      assert.lengthOf(
        claims.filter((claim) => claim._tag === "Success"),
        1,
      );
      const restart = yield* Store.make;
      const current = yield* restart.get(plan.id);
      assert.isNotNull(current);
      assert.deepEqual(current.receipt, running);
      const paused = yield* restart.save(current, {
        plan: { ...plan, state: "paused" },
        receipt: null,
      });
      assert.strictEqual((yield* a.save(current, weekday).pipe(Effect.flip)).code, "conflict");
      assert.strictEqual((yield* b.remove(saved).pipe(Effect.flip)).code, "conflict");
      assert.deepEqual(yield* a.all, [paused]);
      yield* b.remove(paused);
      assert.deepEqual(yield* a.all, []);
      const next = yield* a.save(null, {
        plan: { ...plan, version: "5345fbeb-f3df-44f0-9ab9-facbac009d47" },
        receipt: null,
      });
      assert.strictEqual((yield* b.remove(saved).pipe(Effect.flip)).code, "conflict");
      assert.deepEqual(yield* Stream.runCollect(a.observe(plan.id).pipe(Stream.take(1))), [next]);
      assert.deepEqual(yield* Stream.runCollect(a.plans.pipe(Stream.take(1))), [[next]]);
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);
