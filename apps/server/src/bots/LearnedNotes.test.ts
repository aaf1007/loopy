import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
  ProjectId,
  RunId,
  ThreadId,
  type BotProfile,
  type LearnedCheckRef,
  type ProjectScript,
} from "@t3tools/contracts";
import { SecretResolver } from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { ServerConfig } from "../config.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as Bots from "./BotService.ts";
import { testResolver } from "./fixture.ts";

const shop = ProjectId.make("shop");
const twin = ProjectId.make("shop-copy");
const profile: BotProfile = {
  name: "Bolt",
  avatar: "Bolt",
  soul: "Fix bugs.",
  modelSelection: null,
  memoryMode: "ask",
  enabled: true,
  grants: [],
};
const text = "Run the saved cart check after an edit.";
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
const layer = Bots.layer.pipe(
  Layer.provideMerge(Sqlite.layerMemory),
  Layer.provideMerge(
    ServerConfig.layerTest(import.meta.dirname, { prefix: "learned-notes-" }).pipe(
      Layer.provideMerge(NodeServices.layer),
    ),
  ),
  Layer.provide(Layer.succeed(SecretResolver, testResolver(undefined))),
  Layer.provide(NodeCrypto.layer),
);

const setup = Effect.gen(function* () {
  const bots = yield* Bots.BotService;
  const sql = yield* SqlClient.SqlClient;
  // Two folders with the same name are still two projects.
  for (const [id, root] of [
    [shop, "/work/shop"],
    [twin, "/copy/shop"],
  ])
    yield* sql`INSERT INTO projection_projects (project_id,title,workspace_root,scripts_json,created_at,updated_at)
      VALUES (${id},'Shop',${root},'[]','2026-01-01','2026-01-01')`;
  const { id, revision } = yield* bots.write({ type: "create", profile });
  const other = yield* bots.write({ type: "create", profile: { ...profile, name: "Echo" } });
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
      bots.changeLearned({ id, revision }, { action: "accept", ref, access }, words),
    );
  return { bots, sql, id, revision, other: other.id, access, recalled, accept };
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
      { action: "accept", ref, access: yield* access },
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
      { action: "accept", ref, access: before },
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
