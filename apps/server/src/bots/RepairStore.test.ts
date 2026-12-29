import { assert, it } from "@effect/vitest";
import { ThreadId, RunId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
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
      assert.deepEqual(yield* restart.startingIds, [starting.id]);
      assert.deepEqual(yield* restart.get(starting.id), starting);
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

it.effect("keeps an older running worker reachable without showing every completed job", () =>
  Effect.gen(function* () {
    const store = yield* Store.make;
    const sql = yield* SqlClient.SqlClient;
    const threadId = ThreadId.make("original");
    const runId = RunId.make("original-run");
    yield* store.save(proposal, null);
    const original = yield* store.save(
      { ...proposal, phase: "launched", threadId, runId },
      "pending",
    );
    yield* sql`INSERT INTO orchestration_v2_projection_runs
      (run_id,thread_id,ordinal,provider,status,requested_at,payload_json)
      VALUES (${runId},${threadId},1,'codex','running','2026-01-01','{}')`;
    for (let i = 1; i <= 10; i++) {
      const job = { ...proposal, id: proposal.id.slice(0, -2) + String(i + 10) };
      yield* store.save(job, null);
      yield* store.save({ ...job, phase: "interrupted" }, "pending");
    }
    const rows = yield* store.at(proposal.origin);
    assert.lengthOf(rows, 9);
    assert.deepEqual(rows.at(-1), original);
    yield* sql`UPDATE orchestration_v2_projection_runs SET status='completed' WHERE run_id=${runId}`;
    yield* sql`INSERT INTO orchestration_v2_projection_runs
      (run_id,thread_id,ordinal,provider,status,requested_at,payload_json)
      VALUES ('another-run',${threadId},2,'codex','running','2026-01-02','{}')`;
    assert.lengthOf(yield* store.at(proposal.origin), 8);
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);
