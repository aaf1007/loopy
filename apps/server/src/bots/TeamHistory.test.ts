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

it.effect("binds consent to every reviewed field and consumes it once across restarts", () =>
  Effect.gen(function* () {
    const history = yield* History.make;
    const target = { id: job.request.id, fingerprint: job.plan.fingerprint };
    const save = {
      ...target,
      action: "reply" as const,
      change: { type: "save" as const, text: "A private reply." },
      revision: 0,
    };
    const review = {
      ...target,
      action: "mail" as const,
      command: "review" as const,
      revision: 1,
      envelope: {
        from: "maya@example.invalid",
        to: "sam@example.invalid",
        subject: "Cue",
        operation: "send" as const,
        key: "mail-01",
        version: "grant-one",
      },
      text: "The fix is ready.",
    };
    const confirm = { ...review, command: "confirm" as const, revision: 2 };
    yield* history.reserve(job);
    yield* history.update(target.id, (current) => ({ ...current, phase: "completed" }));
    yield* history.reply(save);
    yield* Effect.flip(history.mail({ ...confirm, revision: 1 }));
    const preview = yield* history.mail(review);
    assert.strictEqual(preview.replyDraft?.mail?.state, "review");
    for (const change of [
      { from: "other@example.invalid" },
      { to: "other@example.invalid" },
      { subject: "Changed" },
      { operation: "saveDraft" as const },
      { key: "other" },
      { version: "new" },
    ])
      yield* Effect.flip(
        history.mail({ ...confirm, envelope: { ...confirm.envelope, ...change } }),
      );
    yield* Effect.flip(history.mail({ ...confirm, text: "Changed" }));
    yield* Effect.flip(history.mail({ ...confirm, fingerprint: "c".repeat(64) }));
    yield* history.reply({ ...save, revision: 2, change: { type: "discard" } });
    yield* Effect.flip(history.mail({ ...review, revision: 3 }));
    const restored = yield* history.reply({ ...save, revision: 3, change: { type: "restore" } });
    assert.isUndefined(restored.replyDraft?.mail);
    yield* history.mail({ ...review, revision: 4 });
    yield* Effect.flip(history.mail(confirm));
    const latest = { ...confirm, revision: 5 };
    const parallel = yield* History.make;
    const attempts = yield* Effect.forEach(
      [history, parallel],
      (store) => Effect.isSuccess(store.mail(latest)),
      { concurrency: 2 },
    );
    assert.deepEqual(attempts.toSorted(), [false, true]);
    const restarted = yield* History.make;
    yield* restarted.recover;
    const uncertain = (yield* restarted.get(target.id)).replyDraft!;
    assert.strictEqual(uncertain.mail?.state, "unknown");
    yield* Effect.flip(restarted.mail(latest));
    yield* Effect.flip(restarted.mail({ ...latest, revision: uncertain.revision }));
    yield* Effect.flip(restarted.reply({ ...save, revision: uncertain.revision }));
    yield* Effect.flip(restarted.delivered({ ...latest, text: "Not the same" }));
    const receipt = yield* restarted.delivered(latest);
    assert.strictEqual(receipt.replyDraft?.mail?.state, "confirmed");
    yield* Effect.flip(
      restarted.reply({
        ...save,
        revision: receipt.replyDraft!.revision,
        change: { type: "discard" },
      }),
    );
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);
