import { assert, it } from "@effect/vitest";
import {
  NodeId,
  ProjectId,
  ProviderTurnId,
  RunId,
  ThreadId,
  type AssignmentChat,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as History from "./SideHistory.ts";

const target: AssignmentChat = {
  threadId: ThreadId.make("main"),
  childThreadId: ThreadId.make("child"),
  taskId: NodeId.make("test"),
  runId: RunId.make("turn"),
  assignment: {
    lead: { id: "1a342819-4d47-449c-873b-b302277459fa", revision: 1 },
    projectId: ProjectId.make("cue"),
    sourceRevision: "a".repeat(40),
    automatic: true,
  },
};
const input = {
  id: "74626d38-c5e9-4a55-9ba8-d2a455a7d484",
  action: "ask" as const,
  text: "What happens with both tracks hidden?",
};

it.effect(
  "claims a retry once, keeps chronological receipts and interrupts pending work on restart",
  () =>
    Effect.gen(function* () {
      const a = yield* History.make;
      const b = yield* History.make;
      const claims = yield* Effect.forEach([a, b], (s) => s.reserve(target, input), {
        concurrency: 2,
      });
      assert.lengthOf(
        claims.filter((c) => c.created),
        1,
      );
      assert.deepEqual(claims[0]?.exchange, claims[1]?.exchange);
      for (const changed of [
        { ...input, action: "guide" as const },
        { ...input, text: "Different" },
      ]) {
        assert.strictEqual((yield* a.reserve(target, changed).pipe(Effect.flip)).code, "conflict");
      }
      const next = { ...input, id: "41c3298e-618a-43d7-9f73-4d51fa7cfceb" };
      yield* a.reserve(target, next);
      const first = yield* b.finish(target, input.id, { type: "answer", text: "No captions." });
      assert.deepEqual((yield* a.reserve(target, input)).exchange, first);
      const restart = yield* History.make;
      yield* restart.recover;
      const recent = yield* restart.recent(target);
      assert.deepEqual(
        recent.map((e) => e.id),
        [input.id, next.id],
      );
      assert.deepEqual(
        recent.map((e) => e.reply),
        [first.reply, { type: "interrupted" }],
      );
      assert.strictEqual(
        (yield* b.finish(target, next.id, { type: "sent" }).pipe(Effect.flip)).code,
        "conflict",
      );
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect(
  "takes the same live check once across devices but allows a different check or later turn",
  () =>
    Effect.gen(function* () {
      const a = yield* History.make;
      const b = yield* History.make;
      const turn = { runId: RunId.make("worker"), providerTurnId: ProviderTurnId.make("first") };
      const guide = { ...input, text: "Check another edge case", action: "guide" as const, turn };
      const mobile = { ...guide, id: "41c3298e-618a-43d7-9f73-4d51fa7cfceb" };
      const claims = yield* Effect.all([a.reserve(target, guide), b.reserve(target, mobile)], {
        concurrency: 2,
      });
      assert.lengthOf(
        claims.filter((c) => c.created),
        1,
      );
      assert.deepEqual(claims[0].exchange, claims[1].exchange);
      const received = claims[0].exchange;
      const duplicate = received.id === guide.id ? mobile : guide;
      const sent = yield* a.finish(target, received.id, { type: "sent" });
      assert.deepEqual((yield* b.reserve(target, duplicate)).exchange, sent);
      assert.lengthOf(yield* a.recent(target), 1);
      assert.isTrue(
        (yield* b.reserve(target, {
          ...guide,
          id: "5d8b75d3-1f1d-4736-83d7-61f504c25628",
          text: "Verify hidden captions.",
        })).created,
      );
      const later = {
        ...guide,
        id: "71224f03-0458-48cc-93d7-1a61fb5783be",
        turn: { ...turn, providerTurnId: ProviderTurnId.make("second") },
      };
      assert.isTrue((yield* b.reserve(target, later)).created);
      const restart = yield* History.make;
      yield* restart.recover;
      const uncertain = yield* restart.reserve(target, {
        ...later,
        id: "cbfe30c0-20d1-46fe-b3c6-9b25661552e3",
      });
      assert.isFalse(uncertain.created);
      assert.deepEqual(uncertain.exchange.reply, { type: "interrupted" });
      assert.isTrue(
        (yield* b.reserve({ ...target, taskId: NodeId.make("sibling") }, guide)).created,
      );
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("isolates assignments and removes both sides of deleted chats", () =>
  Effect.gen(function* () {
    const history = yield* History.make;
    const sql = yield* SqlClient.SqlClient;
    yield* history.reserve(target, input);
    for (const other of [
      { ...target, runId: RunId.make("other") },
      { ...target, taskId: NodeId.make("other") },
      ...[
        { sourceRevision: "b".repeat(40) },
        { projectId: ProjectId.make("loopy") },
        { lead: { ...target.assignment.lead, revision: 2 } },
      ].map((change) => ({ ...target, assignment: { ...target.assignment, ...change } })),
    ]) {
      assert.deepEqual(yield* history.recent(other), []);
      assert.strictEqual(
        (yield* history.finish(other, input.id, { type: "sent" }).pipe(Effect.flip)).code,
        "conflict",
      );
    }
    for (const id of [target.threadId, target.childThreadId]) {
      yield* sql`INSERT INTO orchestration_v2_projection_threads
    (thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,created_at,updated_at,payload_json)
    VALUES (${id},'cue','test','codex','full-access','default','2026-12-30','2026-12-30','{}')`;
      const scoped =
        id === target.threadId ? target : { ...target, threadId: ThreadId.make("next") };
      yield* history.reserve(scoped, input);
      yield* sql`UPDATE orchestration_v2_projection_threads SET deleted_at='2026-12-31' WHERE thread_id=${id}`;
      assert.deepEqual(yield* history.recent(scoped), []);
      assert.strictEqual(
        (yield* history.reserve(scoped, input).pipe(Effect.flip)).code,
        "conflict",
      );
    }
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);
