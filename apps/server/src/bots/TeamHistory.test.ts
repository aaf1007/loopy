import { assert, it } from "@effect/vitest";
import { ProviderInstanceId, ThreadId, type TeamJob } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as History from "./TeamHistory.ts";

const id = (n: number) => `435602b4-4499-4709-9b47-90359251013${n}`;
const lead = { id: id(1), revision: 1 };
const member = { id: id(2), revision: 1 };
const home = { leadId: lead.id, threadId: null };
const job: TeamJob = {
  createdAt: "2026-12-30T10:00:00.000Z",
  request: {
    id: id(3),
    lead,
    threadId: null,
    draft: true,
    projectId: null,
    model: {
      instanceId: ProviderInstanceId.make("local"),
      model: "small",
      destination: "a".repeat(64),
    },
    briefs: [{ member, text: "Draft a reply." }],
  },
  plan: {
    leadName: "Loopy",
    host: "localhost",
    members: [{ ...member, name: "Echo", role: "Writer", kind: "bot", file: null }],
    sourceRevision: null,
    projectTitle: null,
    fingerprint: "b".repeat(64),
    workspace: "d".repeat(64),
  },
  steps: [{ memberId: member.id, phase: "queued", result: null }],
  phase: "running",
  review: null,
};

it.effect(
  "admits a request once, rejects changed inputs and keeps simultaneous conversations separate",
  () =>
    Effect.gen(function* () {
      const history = yield* History.make;
      const receipts = yield* Effect.all([history.reserve(job), history.reserve(job)], {
        concurrency: 2,
      });
      assert.deepEqual(receipts.toSorted(), [false, true]);
      const other = { ...job.request, id: id(4) };
      for (const request of [other, { ...job.request, briefs: [{ member, text: "Changed." }] }]) {
        assert.strictEqual(
          (yield* Effect.flip(history.reserve({ ...job, request }))).code,
          "conflict",
        );
      }
      const threadId = ThreadId.make("one");
      assert.isTrue(yield* history.reserve({ ...job, request: { ...other, threadId } }));
      assert.deepEqual(yield* history.recent(home), [job]);
      assert.deepEqual(yield* history.recent({ ...home, leadId: id(8) }), []);
      yield* history.update(job.request.id, (current) => ({ ...current, phase: "stopped" }));
      const late = yield* history.update(job.request.id, (current) => ({
        ...current,
        phase: "completed",
      }));
      assert.strictEqual(late.phase, "stopped");
      assert.isFalse(yield* history.reserve(job));
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("recovers the completed response after restart without repeating unfinished calls", () =>
  Effect.gen(function* () {
    const history = yield* History.make;
    yield* history.reserve(job);
    const request = { ...job.request, threadId: ThreadId.make("review"), id: id(5) };
    const completed = { memberId: member.id, phase: "completed" as const, result: "Draft ready." };
    yield* history.reserve({ ...job, request, steps: [completed], phase: "reviewing" });
    const restarted = yield* History.make;
    yield* restarted.recover;
    yield* restarted.recover;
    const original = yield* restarted.get(job.request.id);
    assert.strictEqual(original.phase, "interrupted");
    assert.strictEqual(original.steps[0]?.phase, "stopped");
    assert.deepEqual((yield* restarted.get(request.id)).steps, [completed]);
    const newest = { ...job, request: { ...job.request, id: id(6) } };
    assert.isTrue(yield* restarted.reserve(newest));
    const snapshots = yield* restarted.overview.pipe(Stream.take(1), Stream.runCollect);
    assert.deepEqual(snapshots, [[newest]]);
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);
