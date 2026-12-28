import { assert, it } from "@effect/vitest";
import { ThreadId, RunId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as Store from "./RepairStore.ts";

import { proposal } from "./repair.testkit.ts";

it.effect(
  "one client claims a proposal and a restart recovers its original worker without replay",
  () =>
    Effect.gen(function* () {
      const one = yield* Store.make;
      const two = yield* Store.make;
      yield* one.save(proposal, null);
      const other = { ...proposal, id: "7cfa704d-e700-497f-be22-ecaa24b05340" };
      assert.strictEqual((yield* two.save(other, null).pipe(Effect.flip)).code, "conflict");
      const threadId = ThreadId.make("worker");
      const starting = { ...proposal, phase: "starting" as const, threadId };
      const attempts = yield* Effect.forEach(
        [one, two],
        (store) => store.save(starting, "pending").pipe(Effect.result),
        { concurrency: "unbounded" },
      );
      assert.lengthOf(
        attempts.filter((x) => x._tag === "Success"),
        1,
      );
      const restart = yield* Store.make;
      assert.deepEqual(yield* restart.starting, [starting]);
      const launched = yield* restart.save(
        { ...starting, phase: "launched", runId: RunId.make("first") },
        "starting",
      );
      assert.deepEqual(yield* two.get(proposal.id), launched);
      assert.deepEqual(yield* one.at({ kind: "thread", threadId }), [launched]);
      assert.deepEqual(yield* one.at(proposal.origin), [launched]);
      yield* two.save({ ...launched, phase: "dismissed" }, "launched");
      assert.deepEqual(yield* one.at(proposal.origin), []);
      assert.strictEqual((yield* one.save(starting, "pending").pipe(Effect.flip)).code, "conflict");
      yield* one.save(other, null);
      assert.deepEqual(yield* two.at(proposal.origin), [other]);
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);
