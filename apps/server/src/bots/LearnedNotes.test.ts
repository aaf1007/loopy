import { assert, it } from "@effect/vitest";
import {
  RunId,
  ThreadId,
  type LearnedCheckRef,
  type ProjectId,
  type ProjectScript,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { jiraConnection } from "./fixture.ts";
import { learnedBots, learnedLayer as layer, shop, text, twin } from "./learned.testkit.ts";

const ref: LearnedCheckRef = {
  key: "a".repeat(64),
  kind: "file",
  test: "b".repeat(64),
  projectId: shop,
  jobId: "0b2a4104-14e9-481a-8fb3-18b7de070a01",
  baseSha: "c".repeat(40),
  revision: "d".repeat(64),
  passedAt: "2026-12-28T07:00:00.000Z",
};
const setup = Effect.gen(function* () {
  const host = yield* learnedBots;
  const { bots, id } = host;
  const access = Effect.map(bots.learnedAccess(id, shop), (now) => now!.access);
  const recalled = Effect.fn("recalled")(function* (botId: string, projectId: ProjectId) {
    const threadId = ThreadId.make(botId + projectId);
    const context = yield* bots.prepareTurn({
      runId: RunId.make("run"),
      query: "",
      driver: "codex",
      thread: {
        id: threadId,
        projectId,
        bot: { id: botId, home: false, revision: 1, projectId },
        archivedAt: null,
        deletedAt: null,
        lineage: { relationshipToParent: null, parentThreadId: null, rootThreadId: threadId },
      },
    });
    const receipt = yield* bots.lastTurn(threadId);
    assert.strictEqual(context.includes(text), receipt?.versions.length === 1);
    return context.includes(text);
  });
  const accept = (revision: number, words = text) =>
    Effect.flatMap(access, (access) =>
      bots.changeLearned(
        { id, revision },
        { action: "accept", verify: Effect.void, ref, access },
        words,
      ),
    );
  return { ...host, access, recalled, accept };
});

it.effect("recalls an approved check only for its bot, project and conditions", () =>
  Effect.gen(function* () {
    const { bots, sql, id, revision, other, recalled, accept } = yield* setup;
    assert.isFalse(yield* recalled(id, shop));
    yield* accept(0);
    assert.isTrue(yield* recalled(id, shop));
    assert.isFalse(yield* recalled(id, twin));
    assert.isFalse(yield* recalled(other, shop));
    // Approvals, results and daily checks bind to this revision.
    assert.strictEqual((yield* bots.get(id)).revision, revision);

    const scripts: ProjectScript[] = [
      { id: "test", name: "Test", command: "pnpm test", icon: "test", runOnWorktreeCreate: false },
    ];
    yield* sql`UPDATE projection_projects SET scripts_json=${JSON.stringify(scripts)} WHERE project_id=${shop}`;
    assert.isFalse(yield* recalled(id, shop));
    const { notes } = yield* bots.readLearned(id);
    const version = notes[0]!.version;
    yield* bots.changeLearned({ id, revision: 1 }, { action: "forget", version });
    yield* bots.changeLearned({ id, revision: 2 }, { action: "restore", version });
    assert.isFalse(yield* recalled(id, shop), "Restore does not approve new project commands");

    yield* sql`UPDATE projection_projects SET scripts_json='[]',workspace_root='/moved' WHERE project_id=${shop}`;
    assert.isFalse(yield* recalled(id, shop));
    yield* sql`UPDATE projection_projects SET workspace_root='/work/shop' WHERE project_id=${shop}`;
    assert.isTrue(yield* recalled(id, shop));
    yield* sql`UPDATE projection_projects SET archived_at='2026-12-28' WHERE project_id=${shop}`;
    assert.isFalse(yield* recalled(id, shop));
  }).pipe(Effect.provide(layer)),
);

it.effect("keeps versions through edits and lets one of two clients save", () =>
  Effect.gen(function* () {
    const { bots, id, accept, access, recalled } = yield* setup;
    const results = yield* Effect.all([Effect.result(accept(0)), Effect.result(accept(0))], {
      concurrency: 2,
    });
    assert.lengthOf(
      results.filter((result) => result._tag === "Success"),
      1,
    );
    assert.strictEqual((yield* accept(1).pipe(Effect.flip)).code, "conflict");
    const [first] = (yield* bots.readLearned(id)).notes;
    yield* bots.changeLearned(
      { id, revision: 1 },
      { action: "edit", version: first!.version },
      "Use it before a release.",
    );
    const { notes } = yield* bots.readLearned(id);
    assert.deepEqual(
      notes.map(({ status, key, projectId }) => [status, key, projectId]),
      [
        ["active", ref.key, shop],
        ["archived", ref.key, shop],
      ],
    );
    assert.deepEqual(
      (yield* bots.learnedTexts(id, notes)).map((note) => note.text),
      ["Use it before a release.", text],
    );
    yield* bots.changeLearned({ id, revision: 2 }, { action: "restore", version: first!.version });
    assert.isTrue(yield* recalled(id, shop));
    const stale = yield* bots
      .changeLearned({ id, revision: 2 }, { action: "forget", version: first!.version })
      .pipe(Effect.flip);
    assert.strictEqual(stale.code, "conflict");
    yield* bots.changeLearned({ id, revision: 3 }, { action: "forget", version: first!.version });
    assert.isFalse(yield* recalled(id, shop));
    // The user said no. The same check may only come back through Restore.
    const again = bots.changeLearned(
      { id, revision: 4 },
      { action: "accept", verify: Effect.void, ref, access: yield* access },
      text,
    );
    assert.strictEqual((yield* again.pipe(Effect.flip)).code, "conflict");
  }).pipe(Effect.provide(layer)),
);

it.effect("refuses evidence read before the bot or its project changed", () =>
  Effect.gen(function* () {
    const { bots, sql, id, access } = yield* setup;
    const before = yield* access;
    const accept = bots.changeLearned(
      { id, revision: 0 },
      { action: "accept", verify: Effect.void, ref, access: before },
      text,
    );
    yield* sql`UPDATE projection_projects SET workspace_root='/moved' WHERE project_id=${shop}`;
    assert.strictEqual((yield* accept.pipe(Effect.flip)).code, "conflict");
    yield* sql`UPDATE projection_projects SET workspace_root='/work/shop' WHERE project_id=${shop}`;
    yield* bots.write({ type: "enable", id, revision: 1, enabled: false });
    assert.strictEqual((yield* accept.pipe(Effect.flip)).code, "conflict");
    assert.deepEqual((yield* bots.readLearned(id)).notes, []);
  }).pipe(Effect.provide(layer)),
);

it.live("withholds an approved check once a connector the bot uses changes", () =>
  Effect.gen(function* () {
    const { bots, id, revision, recalled, accept } = yield* setup;
    const connect = {
      type: "connect" as const,
      name: "Sample Jira",
      connection: jiraConnection,
      allowCommand: true,
    };
    const server = yield* bots.write({ ...connect, previous: null });
    const { id: _id, revision: _revision, notes: _notes, ...profile } = yield* bots.get(id);
    const grants = [{ ...server, tools: ["search"] }];
    yield* bots.write({ type: "update", id, revision, profile: { ...profile, grants } });
    yield* accept(0);
    assert.isTrue(yield* recalled(id, shop));
    yield* bots.write({ ...connect, previous: server });
    assert.isFalse(yield* recalled(id, shop));
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "forgets a project's notes and checks together, without affecting global notes, a twin or another bot",
  () =>
    Effect.gen(function* () {
      const { bots, id, other, accept, access } = yield* setup;
      yield* accept(0);
      yield* bots.changeLearned(
        { id, revision: 1 },
        {
          action: "accept",
          ref: { ...ref, projectId: twin, key: "f".repeat(64) },
          access: (yield* bots.learnedAccess(id, twin))!.access,
          verify: Effect.void,
        },
        "Twin project",
      );
      yield* bots.changeLearned(
        { id: other, revision: 0 },
        { action: "accept", ref, access: yield* access, verify: Effect.void },
        "Another bot",
      );
      for (const projectId of [null, shop, twin]) {
        const { revision } = yield* bots.get(id);
        yield* bots.write({
          id,
          revision,
          type: "memory",
          change: { action: "remember", text: "Saved note", projectId, sourceThreadId: null },
        });
      }
      const { revision: botRevision } = yield* bots.get(id);
      const forget = { action: "forgetProject" as const, projectId: shop, botRevision };
      const stale = yield* bots
        .changeLearned({ id, revision: 2 }, { ...forget, botRevision: botRevision - 1 })
        .pipe(Effect.flip);
      assert.strictEqual(stale.code, "conflict");
      assert.strictEqual(
        (yield* bots.changeLearned({ id, revision: 1 }, forget).pipe(Effect.flip)).code,
        "conflict",
      );
      assert.ok((yield* bots.get(id)).notes.every((n) => n.status === "active"));
      assert.ok((yield* bots.readLearned(id)).notes.every((n) => n.status === "active"));
      yield* bots.changeLearned({ id, revision: 2 }, forget);
      const { notes, revision } = yield* bots.get(id);
      assert.deepEqual(
        notes.map((n) => [n.projectId, n.status]),
        [
          [twin, "active"],
          [shop, "archived"],
          [null, "active"],
        ],
      );
      const saved = (yield* bots.readLearned(id)).notes;
      assert.deepEqual(
        saved.map((n) => [n.projectId, n.status]),
        [
          [twin, "active"],
          [shop, "archived"],
        ],
      );
      assert.strictEqual((yield* bots.readLearned(other)).notes[0]!.status, "active");
      yield* bots.changeLearned(
        { id, revision: 3 },
        { action: "restore", version: saved[1]!.version },
      );
      assert.strictEqual((yield* bots.get(id)).revision, revision);
      yield* bots.write({
        type: "memory",
        id,
        revision,
        change: { action: "restore", version: notes[1]!.version },
      });
      assert.ok((yield* bots.get(id)).notes.every((n) => n.status === "active"));
      assert.ok((yield* bots.readLearned(id)).notes.every((n) => n.status === "active"));
    }).pipe(Effect.provide(layer)),
);
