import { assert, it } from "@effect/vitest";
import type { TeamQuestion } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as History from "./TeamHistory.ts";
import * as Side from "./TeamSideHistory.ts";
import { teamJob } from "./team.testkit.ts";

const input: TeamQuestion = {
  id: "8a26085d-c968-4d92-8558-1725d6a1745b",
  target: {
    jobId: teamJob.request.id,
    memberId: teamJob.steps[0]!.memberId,
    fingerprint: teamJob.plan.fingerprint,
  },
  text: "Can I ask privately?",
  includeResult: false,
};

it.effect(
  "deduplicates within a teammate chat, recovers independently and forgets deleted work",
  () =>
    Effect.gen(function* () {
      const jobs = yield* History.make;
      const chats = yield* Side.make;
      yield* jobs.reserve(teamJob);
      const receipts = yield* Effect.all([chats.reserve(input), chats.reserve(input)], {
        concurrency: 2,
      });
      assert.deepEqual(receipts.toSorted(), [false, true]);
      for (const patch of [
        { id: teamJob.request.lead.id },
        { includeResult: true },
        { text: "Changed." },
      ]) {
        assert.strictEqual(
          (yield* Effect.flip(chats.reserve({ ...input, ...patch }))).code,
          "conflict",
        );
      }
      const other = { ...input, target: { ...input.target, memberId: teamJob.steps[1]!.memberId } };
      assert.isTrue(yield* chats.reserve(other));
      yield* chats.finish(other, "Only Echo");
      yield* chats.finish(other, "Late duplicate");
      const reloaded = yield* Side.make;
      yield* chats.finish(input, "Late response");
      assert.isFalse(yield* reloaded.reserve(input));
      const [first] = yield* reloaded.recent(input.target);
      assert.strictEqual(first?.status, "interrupted");
      assert.isNull(first?.answer);
      assert.strictEqual((yield* reloaded.recent(other.target))[0]?.answer, "Only Echo");
      assert.deepEqual(yield* jobs.get(teamJob.request.id), teamJob);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DELETE FROM team_requests WHERE id=${teamJob.request.id}`;
      assert.deepEqual(yield* chats.recent(input.target), []);
      assert.strictEqual((yield* Effect.flip(chats.reserve(other))).code, "conflict");
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);
