import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
  isCodingAgent,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type BotBinding,
  type BotProfile,
  type BotWriteResult,
} from "@t3tools/contracts";
import { SecretResolver } from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import { FetchHttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as Statement from "effect/sql/Statement";
import { ServerConfig } from "../config.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as Bots from "./BotService.ts";
import { learnedBots, savedCheck, shop } from "./learned.testkit.ts";
import { jiraConnection, testCredential, testResolver } from "./fixture.ts";

const projectId = ProjectId.make("loopy");
const otherId = ProjectId.make("other");
const scratch = ProjectId.make("scratch");
const base: BotProfile = {
  name: "Jira Scout",
  avatar: "Scout",
  soul: "Prepare my stand-up.",
  modelSelection: null,
  memoryMode: "ask",
  enabled: true,
  grants: [],
};
const highEffort = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.5",
  options: [{ id: "reasoningEffort", value: "high" }],
};
const botLayer = (root: string) =>
  Bots.layer.pipe(
    Layer.provideMerge(Sqlite.layerConfig),
    Layer.provideMerge(ServerConfig.layerTest(import.meta.dirname, root)),
    Layer.provide(Layer.succeed(SecretResolver, testResolver(testCredential))),
    Layer.provide(NodeCrypto.layer),
  );
const thread = (bot: BotBinding, id: string) => ({
  id: ThreadId.make(id),
  bot,
  projectId: bot.projectId ?? scratch,
  archivedAt: null,
  deletedAt: null,
  lineage: { relationshipToParent: null, parentThreadId: null, rootThreadId: ThreadId.make(id) },
});

it.live(
  "keeps Soul and approved Markdown across restarts, isolates projects and records the notes used",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* fs.makeTempDirectoryScoped();
      const saved = yield* Effect.gen(function* () {
        const bots = yield* Bots.BotService;
        const config = yield* ServerConfig;
        const sql = yield* SqlClient.SqlClient;
        const path = yield* Path.Path;
        const created = yield* bots.write({
          type: "create",
          profile: { ...base, modelSelection: highEffort },
        });
        const one = yield* bots.write({
          ...created,
          type: "memory",
          change: {
            action: "remember",
            use: "always",
            text: "Use three short bullets.",
            sourceThreadId: null,
            projectId: null,
          },
        });
        const two = yield* bots.write({
          ...one,
          type: "memory",
          change: {
            action: "remember",
            aliases: ["stand up"],
            text: "Tickets use APP.",
            sourceThreadId: ThreadId.make("review"),
            projectId,
          },
        });
        const long = yield* bots.write({
          ...two,
          type: "memory",
          change: {
            action: "remember",
            text: "Milestone " + "details ".repeat(95).trim(),
            sourceThreadId: null,
            projectId,
          },
        });
        const stale = yield* bots
          .write({ ...one, type: "update", profile: base })
          .pipe(Effect.flip);
        assert.strictEqual(stale.code, "conflict");
        const [row] = yield* sql<{ profile_json: string }>`SELECT profile_json FROM bot_profiles`;
        assert.isFalse(row!.profile_json.includes(base.soul));
        assert.isFalse(row!.profile_json.includes("Tickets use APP."));
        const notes = (yield* bots.get(long.id)).notes;
        assert.strictEqual(
          yield* fs.readFileString(
            path.join(config.stateDir, "bots", created.id, notes[1]!.version, "MEMORY.md"),
          ),
          "Tickets use APP.",
        );
        return long;
      }).pipe(Effect.provide(botLayer(root)), Effect.scoped);
      yield* Effect.gen(function* () {
        const bots = yield* Bots.BotService;
        assert.deepStrictEqual((yield* bots.get(saved.id)).modelSelection, highEffort);
        assert.deepStrictEqual(
          Option.getOrThrow(yield* Stream.runHead(bots.subscribe)).bots[0]?.modelSelection,
          highEffort,
        );
        const selection = { id: saved.id, home: false };
        const local = thread(
          yield* bots.bind({ selection, projectId, driver: "codex" }),
          "loopy-worktree",
        );
        const other = thread(
          yield* bots.bind({ selection, projectId: otherId, driver: "claudeAgent" }),
          "elsewhere",
        );
        const home = thread(
          yield* bots.bind({
            selection: { ...selection, home: true },
            projectId: null,
            driver: "codex",
          }),
          "home",
        );
        const prepare = (chat: ReturnType<typeof thread>, query = "Stand-up") =>
          bots.prepareTurn({
            thread: chat,
            runId: RunId.make("run-" + chat.id),
            query,
            driver: "codex",
          });
        const context = yield* prepare(local);
        assert.include(context, base.soul);
        assert.include(context, "Use three short bullets.");
        assert.include(context, "Tickets use APP.");
        assert.notInclude(context, "Milestone");
        const info = yield* bots.lastTurn(local.id);
        assert.strictEqual(info?.versions.length, 2);
        assert.deepEqual(
          info?.matches?.map((m) => m.reason),
          ["rule", "alias"],
        );
        const unrelatedPrompt = yield* prepare(local, "Review the icon");
        assert.include(unrelatedPrompt, "Use three short bullets.");
        assert.notInclude(unrelatedPrompt, "Tickets use APP.");
        assert.strictEqual(info?.revision, saved.revision);
        assert.include(yield* prepare(local, "Which milestone?"), "Milestone");
        for (const chat of [other, home]) {
          const answer = yield* prepare(chat);
          assert.notInclude(answer, "Tickets use APP.");
          assert.include(answer, "Use three short bullets.");
          assert.notInclude(answer, "Milestone");
        }
        const unrelated = yield* bots.write({
          type: "create",
          profile: { ...base, name: "Echo", soul: "Write tests." },
        });
        const different = thread(
          yield* bots.bind({
            selection: { id: unrelated.id, home: false },
            projectId,
            driver: "codex",
          }),
          "echo",
        );
        assert.notInclude(yield* prepare(different), "Tickets use APP.");
        assert.notInclude(yield* prepare(different), base.soul);
        const changed = yield* bots.write({
          ...saved,
          type: "update",
          profile: { ...base, soul: "Flag urgent tickets." },
        });
        assert.include(yield* prepare(local), "Flag urgent tickets.");
        assert.strictEqual((yield* bots.lastTurn(local.id))?.revision, changed.revision);
        const disabled = yield* bots.write({ ...changed, type: "enable", enabled: false });
        assert.strictEqual((yield* prepare(local).pipe(Effect.flip)).code, "disabled");
        assert.strictEqual(
          (yield* bots.bind({ selection, projectId, driver: "codex" }).pipe(Effect.flip)).code,
          "disabled",
        );
        yield* bots.write({ ...disabled, type: "enable", enabled: true });
        assert.include(yield* prepare(local), "Tickets use APP.");
      }).pipe(Effect.provide(botLayer(root)));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.live("keeps model setup explicit and uses text after losing the local cache", () =>
  Effect.gen(function* () {
    const root = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    const calls: string[] = [];
    yield* Effect.gen(function* () {
      const bots = yield* Bots.BotService;
      const sql = yield* SqlClient.SqlClient;
      const created = yield* bots.write({ type: "create", profile: base });
      const bot = yield* bots.write({
        ...created,
        type: "memory",
        change: {
          action: "remember",
          text: "Use a clean branch.",
          projectId,
          sourceThreadId: null,
        },
      });
      const chat = thread({ ...bot, home: false, projectId }, "local");
      const prepare = bots.prepareTurn({
        thread: chat,
        runId: RunId.make("lookup"),
        query: "Which branch?",
        driver: "codex",
      });
      assert.include(yield* prepare, "Use a clean branch.");
      assert.equal((yield* bots.lastTurn(chat.id))?.search, "text");
      const enable = { ...bot, type: "memorySearch" as const, enabled: true };
      assert.equal(
        (yield* Effect.flip(bots.write({ ...enable, leadId: created.id }))).code,
        "denied",
      );
      assert.equal((yield* Effect.flip(bots.write({ ...enable, revision: 1 }))).code, "conflict");
      assert.isEmpty(calls);
      assert.equal((yield* Effect.flip(bots.write(enable))).code, "offline");
      assert.lengthOf(calls, 1);
      assert.isFalse((yield* bots.get(bot.id)).localSearch);
      yield* sql`UPDATE bot_profiles SET profile_json=json_set(profile_json, '$.localSearch', json('true')) WHERE id=${bot.id}`;
      const edited = yield* bots.write({
        ...bot,
        type: "update",
        profile: { ...base, name: "Atlas" },
      });
      assert.isTrue((yield* bots.get(bot.id)).localSearch);
      assert.include(yield* prepare, "Use a clean branch.");
      assert.equal((yield* bots.lastTurn(chat.id))?.search, "offline");
      yield* bots.write({ ...edited, type: "memorySearch", enabled: false });
      assert.isFalse((yield* bots.get(bot.id)).localSearch);
      assert.lengthOf(calls, 1);
    }).pipe(
      Effect.provide(botLayer(root)),
      Effect.provideService(FetchHttpClient.Fetch, async (url) => {
        calls.push(String(url));
        return new Response(null, { status: 503 });
      }),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live(
  "requires review of proposed memory and supports edits, forgetting, undo and manual mode",
  () =>
    Effect.gen(function* () {
      const bots = yield* Bots.BotService;
      const created = yield* bots.write({ type: "create", profile: base });
      const chat = thread({ ...created, home: false, projectId }, "review");
      const prepare = bots.prepareTurn({
        thread: chat,
        runId: RunId.make("run"),
        query: "ticket prefix",
        driver: "codex",
      });
      const suggestion = { text: "Project-specific note", scope: "project" as const };
      yield* bots.suggest(chat, suggestion);
      assert.notInclude(yield* prepare, suggestion.text);
      const pending = yield* bots.get(created.id);
      assert.strictEqual(pending.notes[0]?.sourceThreadId, chat.id);
      assert.strictEqual(pending.notes[0]?.projectId, projectId);
      const dismissed = yield* bots.write({
        type: "memory",
        id: pending.id,
        revision: pending.revision,
        change: { action: "dismiss", version: pending.notes[0]!.version },
      });
      assert.isEmpty((yield* bots.get(dismissed.id)).notes);
      yield* bots.suggest(chat, suggestion);
      const proposed = yield* bots.get(created.id);
      const remember = (key: BotWriteResult, version: string, text: string) =>
        bots.write({
          id: key.id,
          revision: key.revision,
          type: "memory",
          change: { action: "remember", version, text, sourceThreadId: null, projectId },
        });
      const original = yield* remember(proposed, proposed.notes[0]!.version, "APP prefix");
      assert.include(yield* prepare, "APP prefix");
      const note = (yield* bots.get(original.id)).notes[0]!;
      assert.strictEqual(original.noteVersion, note.version);
      assert.strictEqual(note.sourceThreadId, chat.id);
      const edited = yield* remember(original, note.version, "WEB prefix");
      assert.notInclude(yield* prepare, "APP prefix");
      assert.include(yield* prepare, "WEB prefix");
      const latest = (yield* bots.get(edited.id)).notes[0]!;
      assert.strictEqual(edited.noteVersion, latest.version);
      assert.notStrictEqual(edited.noteVersion, original.noteVersion);
      const forgotten = yield* bots.write({
        ...edited,
        type: "memory",
        change: { action: "forget", version: latest.version },
      });
      assert.isUndefined(forgotten.noteVersion);
      assert.notInclude(yield* prepare, "WEB prefix");
      const restored = yield* bots.write({
        ...forgotten,
        type: "memory",
        change: { action: "restore", version: note.version },
      });
      assert.include(yield* prepare, "APP prefix");
      assert.notInclude(yield* prepare, "WEB prefix");
      yield* bots.write({
        ...restored,
        type: "update",
        profile: { ...base, memoryMode: "manual" },
      });
      assert.strictEqual((yield* bots.suggest(chat, suggestion).pipe(Effect.flip)).code, "denied");
    }).pipe(
      Effect.provide(
        Bots.layer.pipe(
          Layer.provide(Sqlite.layerMemory),
          Layer.provide(ServerConfig.layerTest(import.meta.dirname, { prefix: "bot-notes" })),
          Layer.provide(Layer.succeed(SecretResolver, testResolver(testCredential))),
          Layer.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
        ),
      ),
    ),
);

it.live("finds a bot's Home through its index beside a thread with a malformed payload", () =>
  Effect.gen(function* () {
    const root = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    yield* Effect.gen(function* () {
      const bots = yield* Bots.BotService;
      const sql = yield* SqlClient.SqlClient;
      const { id } = yield* bots.write({ type: "create", profile: base });
      const insertThread = (threadId: string, payload: string) => sql`
        INSERT INTO orchestration_v2_projection_threads (
          thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
          created_at, updated_at, payload_json
        ) VALUES (
          ${threadId}, ${scratch}, ${threadId}, 'codex', 'full-access', 'default',
          '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', ${payload}
        )
      `;
      yield* insertThread("malformed", "{broken");
      yield* insertThread("home", JSON.stringify({ bot: { id, home: true } }));

      const statements: string[] = [];
      const observe: Statement.Transformer = (statement) => {
        statements.push(statement.compile()[0]);
        return Effect.succeed(statement);
      };
      const directory = yield* Stream.runHead(bots.subscribe).pipe(
        Effect.provideService(Statement.CurrentTransformer, observe),
      );

      assert.strictEqual(Option.getOrThrow(directory).bots[0]?.homeThreadId, "home");
      const lookup = statements.find((statement) => statement.includes("$.bot.home"));
      const plan = yield* sql.unsafe<{ detail: string }>(`EXPLAIN QUERY PLAN ${lookup}`);
      assert.isTrue(
        plan.some((row) => row.detail.includes("USING INDEX bot_home")),
        JSON.stringify(plan),
      );
    }).pipe(Effect.provide(botLayer(root)));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("edits one tool grant without granting stale servers or blocking removal", () =>
  Effect.gen(function* () {
    const root = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    yield* Effect.gen(function* () {
      const bots = yield* Bots.BotService;
      const connect = {
        type: "connect" as const,
        name: "Work Jira",
        connection: jiraConnection,
        app: "jira" as const,
        allowCommand: true,
        previous: null,
      };
      const work = yield* bots.write(connect);
      const personal = yield* bots.write({ ...connect, name: "Personal Jira" });
      const lead = yield* bots.write({ type: "create", profile: base });
      const other = yield* bots.write({ type: "create", profile: base });
      const member = yield* bots.write({
        type: "addTeammate",
        lead,
        role: "Reviewer",
        profile: { ...base, kind: "coding", memoryMode: "manual" },
      });
      const access = { type: "appTools" as const, connector: work, tools: ["search"] };
      const error = (input: Parameters<typeof bots.write>[0]) =>
        bots.write(input).pipe(
          Effect.flip,
          Effect.map((error) => error.code),
        );
      assert.strictEqual(yield* error({ ...access, ...member }), "denied");
      assert.strictEqual(yield* error({ ...access, ...lead, tools: ["invented"] }), "denied");
      assert.strictEqual(
        yield* error({ ...access, ...lead, tools: ["search", "search"] }),
        "invalid",
      );
      const granted = yield* bots.write({ ...access, ...lead });
      assert.deepEqual(yield* bots.write({ ...access, ...granted }), granted);
      assert.strictEqual(yield* error({ ...access, ...lead, tools: [] }), "conflict");
      const open = (id: string) =>
        bots
          .bind({ selection: { id, home: false }, projectId, driver: "codex" })
          .pipe(Effect.map((bot) => thread(bot, id)));
      const chat = yield* open(lead.id);
      const input = { connector: "Work Jira", tool: "search", args: { key: "APP-42" } };
      assert.include(yield* bots.call(chat, input), "APP-42");
      assert.strictEqual(
        (yield* bots.call(chat, { ...input, tool: "read" }).pipe(Effect.flip)).code,
        "denied",
      );
      assert.strictEqual(
        (yield* bots.call(yield* open(other.id), input).pipe(Effect.flip)).code,
        "denied",
      );
      const both = yield* bots.write({ ...access, ...granted, connector: personal });
      yield* bots.write({ ...connect, name: "Personal Jira", previous: personal });
      assert.strictEqual(yield* error({ ...access, ...both, connector: personal }), "conflict");
      const revoked = yield* bots.write({ ...access, ...both, tools: [] });
      assert.deepEqual((yield* bots.get(lead.id)).grants, [{ ...personal, tools: ["search"] }]);
      assert.isEmpty(yield* bots.tools(chat));
      assert.strictEqual((yield* bots.call(chat, input).pipe(Effect.flip)).code, "denied");
      const disabled = yield* bots.write({ ...revoked, type: "enable", enabled: false });
      assert.strictEqual(yield* error({ ...access, ...disabled }), "disabled");
    }).pipe(Effect.provide(botLayer(root)));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("checks connector and profile revisions for every call in open conversations", () =>
  Effect.gen(function* () {
    const bots = yield* Bots.BotService;
    const connect = {
      type: "connect" as const,
      name: "Sample Jira",
      connection: jiraConnection,
      allowCommand: true,
    };
    const server = yield* bots.write({ ...connect, previous: null, app: "jira" });
    assert.strictEqual((yield* bots.getConnector(server.id)).app, "jira");
    const profile = { ...base, grants: [{ ...server, tools: ["search", "read"] }] };
    const saved = yield* bots.write({ type: "create", profile });
    const selection = { id: saved.id, home: false };
    const chat = thread(yield* bots.bind({ selection, projectId, driver: "codex" }), "main");
    const input = { connector: "Sample Jira", tool: "search", args: { key: "APP-42" } };
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ connector_json: string }>`SELECT connector_json FROM bot_connectors`;
    assert.notInclude(row!.connector_json, testCredential);
    assert.deepEqual(
      (yield* bots.tools(chat)).map((tool) => tool.name),
      ["search", "read"],
    );
    assert.strictEqual(yield* bots.call(chat, input), "search APP-42 In review [redacted]");
    assert.strictEqual(
      (yield* bots.call(chat, { ...input, tool: "update" }).pipe(Effect.flip)).code,
      "denied",
    );
    const { bot: _bot, ...ordinary } = chat;
    assert.strictEqual((yield* bots.call(ordinary, input).pipe(Effect.flip)).code, "denied");
    assert.strictEqual(
      (yield* bots
        .call({ ...chat, lineage: { ...chat.lineage, relationshipToParent: "subagent" } }, input)
        .pipe(Effect.flip)).code,
      "denied",
    );
    assert.strictEqual(
      (yield* bots.bind({ selection, projectId, driver: "unavailable" }).pipe(Effect.flip)).code,
      "unsupported",
    );
    const isolated = thread(
      yield* bots.bind({
        selection: { ...selection, connectorAccess: "none" },
        projectId,
        driver: "unavailable",
      }),
      "repair",
    );
    assert.isEmpty(yield* bots.tools(isolated));
    assert.strictEqual((yield* bots.call(isolated, input).pipe(Effect.flip)).code, "denied");
    for (const driver of ["codex", "unavailable"]) {
      const context = yield* bots.prepareTurn({
        thread: isolated,
        query: "Check the code",
        runId: RunId.make(driver),
        driver,
      });
      assert.notInclude(context, "bot_call_tool");
    }
    yield* bots.suggest(isolated, { text: "Check the ticket prefix.", scope: "project" });
    const updated = yield* bots.get(saved.id);
    assert.deepEqual(updated.grants, profile.grants);
    assert.isEmpty(yield* bots.tools(isolated));
    assert.strictEqual((yield* bots.call(isolated, input).pipe(Effect.flip)).code, "denied");
    assert.include(yield* bots.call(chat, input), "APP-42");
    const revoked = yield* bots.write({
      id: saved.id,
      revision: updated.revision,
      type: "update",
      profile: base,
    });
    assert.strictEqual((yield* bots.call(chat, input).pipe(Effect.flip)).code, "denied");
    const enabled = yield* bots.write({ ...revoked, type: "update", profile });
    const refreshed = yield* bots.write({ ...connect, previous: server });
    assert.isEmpty(yield* bots.tools(chat));
    assert.strictEqual((yield* bots.call(chat, input).pipe(Effect.flip)).code, "denied");
    const directory = Option.getOrThrow(yield* Stream.runHead(bots.subscribe));
    assert.isTrue(directory.bots[0]?.needsReview);
    assert.notProperty(directory.bots[0]!, "soul");
    assert.notProperty(directory.connectors[0]!, "connection");
    assert.strictEqual(directory.connectors[0]?.app, "jira");
    yield* bots.write({
      ...enabled,
      type: "update",
      profile: { ...base, grants: [{ ...refreshed, tools: ["search"] }] },
    });
    assert.include(yield* bots.call(chat, input), "APP-42");
    assert.isEmpty(yield* bots.tools(isolated));
    assert.strictEqual((yield* bots.call(isolated, input).pipe(Effect.flip)).code, "denied");
    const ungrouped = yield* bots.write({ ...connect, previous: refreshed, app: null });
    assert.isNull((yield* bots.getConnector(server.id)).app);
    assert.isEmpty(yield* bots.tools(chat));
    yield* bots.write({ ...ungrouped, type: "disconnect" });
    assert.strictEqual((yield* bots.call(chat, input).pipe(Effect.flip)).code, "denied");
  }).pipe(
    Effect.provide(
      Bots.layer.pipe(
        Layer.provideMerge(Sqlite.layerMemory),
        Layer.provide(ServerConfig.layerTest(import.meta.dirname, { prefix: "bot-mcp" })),
        Layer.provide(Layer.succeed(SecretResolver, testResolver(testCredential))),
        Layer.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
      ),
    ),
  ),
);

it.live("keeps project roles through restarts, old editors and same-name creations", () =>
  Effect.gen(function* () {
    const root = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    const ids = yield* Effect.gen(function* () {
      const bots = yield* Bots.BotService;
      const create = (kind: "coding" | "bot") =>
        bots.write({
          type: "create",
          profile: {
            ...base,
            character: { face: "Dot", color: "#f55d69" },
            kind,
            autoDelegate: false,
          },
        });
      const first = yield* create("coding");
      const other = yield* create("coding");
      const personal = yield* create("bot");
      const updated = yield* bots.write({
        ...first,
        type: "update",
        profile: { ...base, name: "Renamed" },
      });
      assert.strictEqual(
        (yield* bots
          .write({
            ...updated,
            type: "update",
            profile: { ...base, kind: "bot" },
          })
          .pipe(Effect.flip)).code,
        "invalid",
      );
      return { first: updated.id, other: other.id, personal: personal.id };
    }).pipe(Effect.provide(botLayer(root)));

    yield* Effect.gen(function* () {
      const bots = yield* Bots.BotService;
      const list = Option.getOrThrow(yield* Stream.runHead(bots.subscribe)).bots;
      assert.lengthOf(list, 3);
      assert.notEqual(ids.first, ids.other);
      const profile = yield* bots.get(ids.first);
      assert.strictEqual(profile.kind, "coding");
      assert.isFalse(profile.autoDelegate);
      assert.deepStrictEqual(profile.character, { face: "Dot", color: "#f55d69" });
      assert.deepStrictEqual(
        list.find((row) => row.id === ids.first)?.character,
        profile.character,
      );
      yield* bots.write({
        id: ids.first,
        revision: profile.revision,
        type: "update",
        profile: { ...base, avatar: "Pip" },
      });
      assert.isUndefined((yield* bots.get(ids.first)).character);
      assert.strictEqual(list.find((row) => row.id === ids.first)?.name, "Renamed");
      assert.lengthOf(list.filter(isCodingAgent), 2);
      const bind = (id: string, project: ProjectId | null) =>
        bots.bind({ selection: { id, home: !project }, projectId: project, driver: "codex" });
      for (const project of [projectId, projectId, otherId]) {
        assert.strictEqual((yield* bind(ids.first, project)).projectId, project);
      }
      assert.strictEqual((yield* bind(ids.personal, null)).id, ids.personal);
      assert.strictEqual((yield* Effect.flip(bind(ids.personal, projectId))).code, "invalid");
      assert.strictEqual((yield* Effect.flip(bind(ids.first, null))).code, "invalid");
    }).pipe(Effect.provide(botLayer(root)));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live(
  "changes future delegation without invalidating existing work or widening permissions",
  () =>
    Effect.gen(function* () {
      const root = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      yield* Effect.gen(function* () {
        const bots = yield* Bots.BotService;
        const profile = { ...base, kind: "coding" as const };
        const lead = yield* bots.write({ type: "create", profile });
        const member = yield* bots.write({
          type: "addTeammate",
          lead,
          role: "Testing",
          profile: { ...profile, memoryMode: "manual" },
        });
        const parent = thread({ ...lead, home: false, projectId }, "parent");
        const assign = (automatic: boolean) =>
          bots.assign({ parent, teammate: member, sourceRevision: "7".repeat(40), automatic });
        const first = yield* assign(true);
        assert.isDefined(first);
        const change = (ref: BotWriteResult, automatic: boolean) =>
          bots.write({ ...ref, type: "delegation", automatic });
        assert.strictEqual((yield* Effect.flip(change(member, true))).code, "denied");
        const off = yield* change(lead, false);
        yield* bots.requireRevision(first!.botAssignment.lead, "work");
        assert.strictEqual((yield* Effect.flip(change(lead, true))).code, "conflict");
        assert.strictEqual((yield* Effect.flip(assign(true))).code, "invalid");
        assert.isFalse((yield* assign(false))?.botAssignment.automatic);
        const on = yield* change(off, true);
        assert.isTrue((yield* assign(true))?.botAssignment.automatic);
        const renamed = yield* bots.write({
          ...on,
          type: "update",
          profile: { ...profile, name: "New name", autoDelegate: false },
        });
        yield* bots.requireRevision(lead, "work");
        yield* bots.write({
          ...renamed,
          type: "update",
          profile: { ...profile, soul: "Different rules." },
        });
        assert.strictEqual(
          (yield* Effect.flip(bots.requireRevision(lead, "work"))).code,
          "conflict",
        );
        const personal = yield* bots.write({ type: "create", profile: { ...base, kind: "bot" } });
        assert.strictEqual((yield* Effect.flip(change(personal, true))).code, "denied");
      }).pipe(Effect.provide(botLayer(root)));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("creates each starter once per host while leaving custom profiles independent", () =>
  Effect.gen(function* () {
    const root = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    yield* Effect.gen(function* () {
      const bots = yield* Bots.BotService;
      const create = bots.write({ type: "create", starter: "loopy", profile: base });
      const saved = yield* create;
      assert.strictEqual((yield* Effect.flip(create)).code, "conflict");
      yield* bots.requireRevision(saved);
      const edited = yield* bots.write({
        ...saved,
        type: "update",
        profile: { ...base, name: "Daily" },
      });
      assert.strictEqual(
        Option.getOrThrow(yield* Stream.runHead(bots.subscribe)).bots[0]?.starter,
        "loopy",
      );
      assert.strictEqual(yield* bots.enabledRevision(saved.id), edited.revision);
      yield* bots.requireRevision(saved, "routine");
      assert.strictEqual((yield* bots.requireRevision(saved).pipe(Effect.flip)).code, "conflict");
      yield* bots.write({ type: "create", profile: base });
      const bolt = yield* bots.write({ type: "create", starter: "bolt", profile: base });
      assert.strictEqual(
        (yield* bots.requireRevision(bolt, "routine").pipe(Effect.flip)).code,
        "denied",
      );
      const all = Option.getOrThrow(yield* Stream.runHead(bots.subscribe)).bots;
      assert.deepEqual(
        all.filter(isCodingAgent).map((row) => row.id),
        [bolt.id],
      );
      const disabled = yield* bots.write({
        ...edited,
        type: "update",
        profile: { ...base, enabled: false },
      });
      assert.strictEqual(
        (yield* bots.enabledRevision(disabled.id).pipe(Effect.flip)).code,
        "disabled",
      );
      assert.strictEqual(
        (yield* bots.requireRevision(disabled).pipe(Effect.flip)).code,
        "disabled",
      );
    }).pipe(Effect.provide(botLayer(root)));
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.live("scopes a private teammate to one lead across restarts, replacement and restoration", () =>
  Effect.gen(function* () {
    const root = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    const profile: BotProfile = { ...base, name: "Scout", memoryMode: "manual", kind: "coding" };
    const note = "Cue captions must stay hidden during export.";
    const change = { action: "remember" as const, text: note, projectId, sourceThreadId: null };
    const { bolt, loopy, first, second, standalone } = yield* Effect.gen(function* () {
      const bots = yield* Bots.BotService;
      const bolt = yield* bots.write({ type: "create", profile: { ...profile, name: "Bolt" } });
      const loopy = yield* bots.write({
        type: "create",
        profile: { ...base, kind: "bot", name: "Loopy" },
      });
      const add = (lead: BotWriteResult, settings = profile) =>
        bots.write({ type: "addTeammate", lead, role: "Test", profile: settings });
      const scout = yield* add(bolt);
      const second = yield* add(loopy);
      const standalone = yield* bots.write({ type: "create", profile });
      const first = yield* bots.write({ ...scout, leadId: bolt.id, type: "memory", change });
      assert.strictEqual((yield* Effect.flip(add(first))).code, "denied");
      for (const override of [
        { autoDelegate: true },
        { memoryMode: "ask" as const },
        { grants: [{ id: loopy.id, revision: 1, tools: ["read"] }] },
      ]) {
        assert.strictEqual(
          (yield* Effect.flip(add(bolt, { ...profile, ...override }))).code,
          "invalid",
        );
      }
      assert.strictEqual(
        (yield* Effect.flip(
          bots.write({
            ...first,
            leadId: bolt.id,
            type: "memory",
            change: { ...change, projectId: null },
          }),
        )).code,
        "invalid",
      );
      return { bolt, loopy, first, second, standalone };
    }).pipe(Effect.provide(botLayer(root)), Effect.scoped);
    yield* Effect.gen(function* () {
      const bots = yield* Bots.BotService;
      const directory = Option.getOrThrow(yield* Stream.runHead(bots.subscribe));
      assert.lengthOf(directory.bots, 3);
      assert.lengthOf(directory.teammates ?? [], 2);
      const work = (id: string, leadId?: string, project = projectId) =>
        bots.bind({
          selection: { id, home: false, ...(leadId ? { leadId } : {}) },
          projectId: project,
          driver: "codex",
        });
      for (const leadId of [undefined, loopy.id, first.id]) {
        assert.strictEqual((yield* Effect.flip(bots.get(first.id, leadId))).code, "denied");
        assert.strictEqual((yield* Effect.flip(work(first.id, leadId))).code, "denied");
        const scope = { ...first, ...(leadId ? { leadId } : {}) };
        assert.strictEqual(
          (yield* Effect.flip(bots.write({ ...scope, type: "memory", change }))).code,
          "denied",
        );
        assert.strictEqual(
          (yield* Effect.flip(bots.write({ ...scope, type: "enable", enabled: false }))).code,
          "denied",
        );
      }
      const renamed = yield* bots.write({
        ...first,
        leadId: bolt.id,
        type: "update",
        role: "Reviewer",
        profile: { ...profile, name: "Pat" },
      });
      assert.strictEqual((yield* bots.get(first.id, bolt.id)).membership?.role, "Reviewer");
      const ask = (bot: BotBinding, id: string) =>
        bots.prepareTurn({
          thread: thread(bot, id),
          runId: RunId.make(id),
          driver: "codex",
          query: "What about Cue captions?",
        });
      const privateBot = yield* work(first.id, bolt.id);
      assert.include(yield* ask(privateBot, "first"), note);
      assert.include(yield* ask(privateBot, "next"), note);
      assert.notInclude(yield* ask(yield* work(first.id, bolt.id, otherId), "elsewhere"), note);
      assert.notInclude(yield* ask(yield* work(second.id, loopy.id), "second"), note);
      assert.notInclude(yield* ask(yield* work(standalone.id), "standalone"), note);
      assert.strictEqual(
        (yield* Effect.flip(ask({ ...privateBot, leadId: loopy.id }, "forged"))).code,
        "denied",
      );
      const disabled = yield* bots.write({
        ...renamed,
        type: "enable",
        enabled: false,
        leadId: bolt.id,
      });
      assert.strictEqual((yield* Effect.flip(ask(privateBot, "removed"))).code, "disabled");
      const replacement = yield* bots.write({
        type: "addTeammate",
        lead: bolt,
        role: "Test",
        profile,
      });
      assert.notEqual(replacement.id, first.id);
      assert.notInclude(yield* ask(yield* work(replacement.id, bolt.id), "new"), note);
      yield* bots.write({ ...disabled, type: "enable", enabled: true, leadId: bolt.id });
      assert.include(yield* ask(privateBot, "restored"), note);
      yield* bots.write({ ...bolt, type: "enable", enabled: false });
      assert.strictEqual((yield* Effect.flip(ask(privateBot, "disabled-lead"))).code, "disabled");
    }).pipe(Effect.provide(botLayer(root)));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live(
  "offers only this lead's eligible teammates and no private instructions, notes or other names",
  () =>
    Effect.gen(function* () {
      const root = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      yield* Effect.gen(function* () {
        const bots = yield* Bots.BotService;
        const profile = { ...base, kind: "coding" as const };
        const lead = yield* bots.write({ type: "create", profile });
        const another = yield* bots.write({ type: "create", profile });
        const add = (owner: BotWriteResult, name: string, enabled = true) =>
          bots.write({
            type: "addTeammate",
            lead: owner,
            role: "Test accessibility",
            profile: {
              ...profile,
              name,
              soul: "Private instructions",
              memoryMode: "manual",
              enabled,
            },
          });
        const member = yield* add(lead, "Test Scout");
        const foreign = yield* add(another, "Foreign Scout");
        const inactive = yield* add(lead, "Former Scout", false);
        const ask = (binding: BotBinding) =>
          bots.prepareTurn({
            thread: thread(binding, binding.id),
            driver: "acpRegistry",
            runId: RunId.make("run"),
            query: "Test accessibility",
          });
        const parent = { ...lead, projectId, home: false };
        const brief = yield* ask(parent);
        for (const text of [
          member.id,
          "Test Scout",
          "Test accessibility",
          "delegate_task",
          "worktree",
          "clientRequestId",
        ])
          assert.include(brief, text);
        for (const text of [
          foreign.id,
          inactive.id,
          "Foreign Scout",
          "Former Scout",
          "Private instructions",
        ])
          assert.notInclude(brief, text);
        const direct = yield* ask({ ...member, projectId, home: false, leadId: lead.id });
        assert.include(direct, "Private instructions");
        assert.notInclude(direct, "delegate_task");
        yield* bots.write({
          ...lead,
          type: "update",
          profile: { ...profile, autoDelegate: false },
        });
        const solo = yield* ask(parent);
        assert.include(solo, "Automatic delegation is off");
        assert.notInclude(solo, member.id);
      }).pipe(Effect.provide(botLayer(root)));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live("binds mixed briefs to a single lead and checks the coding conversation", () =>
  Effect.gen(function* () {
    const root = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    yield* Effect.gen(function* () {
      const bots = yield* Bots.BotService;
      const personal = yield* bots.write({
        type: "create",
        profile: { ...base, name: "Loopy", kind: "bot" },
      });
      const lead = yield* bots.write({
        type: "create",
        profile: { ...base, name: "Bolt", kind: "coding" },
      });
      const add = (owner: BotWriteResult, kind: "coding" | "bot") =>
        bots.write({
          type: "addTeammate",
          lead: owner,
          role: "Inspect",
          profile: { ...base, kind, memoryMode: "manual", name: kind === "bot" ? "Echo" : "Scout" },
        });
      const own = yield* add(lead, "coding");
      const other = yield* add(personal, "coding");
      const writer = yield* add(lead, "bot");
      const personalWriter = yield* add(personal, "bot");
      const brief = (member: BotWriteResult) => ({ member, text: "What happened?" });
      const parent = thread({ ...lead, projectId, home: false }, "coding");
      const request = {
        lead,
        threadId: parent.id,
        projectId,
        draft: false,
        briefs: [brief(own), brief(writer)],
      };
      const home = {
        ...request,
        lead: personal,
        threadId: null,
        briefs: [brief(other), brief(personalWriter)],
      };
      assert.deepEqual(
        (yield* bots.teamRoster(request, parent)).members.map((item) => item.id),
        [own.id, writer.id],
      );
      assert.deepEqual(
        (yield* bots.teamRoster(home, null)).members.map((item) => item.id),
        [other.id, personalWriter.id],
      );
      assert.isDefined(
        yield* bots.teamRoster({ ...home, projectId: null, briefs: [brief(personalWriter)] }, null),
      );
      assert.isDefined(yield* bots.teamRoster({ ...request, draft: true }, null));
      const fails = (effect: ReturnType<typeof bots.teamRoster>) =>
        Effect.map(Effect.flip(effect), (error) => error.code);
      const research = {
        ...home,
        projectId: null,
        briefs: [brief(personal)],
        research: [{ title: "A", text: "one" }],
      };
      assert.deepEqual(yield* bots.teamRoster(research, null), { leadName: "Loopy", members: [] });
      assert.strictEqual(
        yield* fails(bots.teamRoster({ ...research, briefs: [brief(personalWriter)] }, null)),
        "denied",
      );
      assert.strictEqual(yield* fails(bots.teamRoster({ ...research, lead }, null)), "denied");
      for (const changed of [
        { ...request, projectId: otherId },
        { ...request, threadId: null },
        { ...request, briefs: [brief(other)] },
        { ...request, briefs: [{ ...brief(writer), file: "index.ts" }] },
      ])
        assert.strictEqual(yield* fails(bots.teamRoster(changed, parent)), "denied");
      for (const changed of [
        { ...home, briefs: [brief(own)] },
        { ...home, lead: own },
        { ...home, projectId: null },
      ])
        assert.strictEqual(yield* fails(bots.teamRoster(changed, null)), "denied");
      assert.strictEqual(yield* fails(bots.teamRoster(request, null)), "denied");
      const noApps = { ...parent, bot: { ...parent.bot, connectorAccess: "none" as const } };
      assert.isDefined(yield* bots.teamRoster(request, noApps));
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT INTO project_repairs (id, origin, worker_id, created_at, phase, payload)
        VALUES ('repair', 'original', ${parent.id}, '2026-12-31', 'launched', '{}')`;
      assert.strictEqual(yield* fails(bots.teamRoster(request, noApps)), "denied");
      yield* sql`DELETE FROM project_repairs WHERE id = 'repair'`;
      yield* sql`INSERT INTO private_fixes (job_id,origin,project_id,work_key,worker_id,revision,phase,updated_at,payload)
        VALUES ('check','home',${projectId},'fixture',${parent.id},1,'kept','2026-12-31','{}')`;
      assert.strictEqual(yield* fails(bots.teamRoster(request, noApps)), "denied");
      yield* sql`DELETE FROM private_fixes WHERE job_id = 'check'`;
      const disabled = yield* bots.write({
        type: "enable",
        leadId: lead.id,
        ...own,
        enabled: false,
      });
      assert.strictEqual(yield* fails(bots.teamRoster(request, parent)), "disabled");
      yield* bots.write({ type: "enable", leadId: lead.id, ...disabled, enabled: true });
      assert.strictEqual(yield* fails(bots.teamRoster(request, parent)), "conflict");
    }).pipe(Effect.provide(botLayer(root)));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live.each(["forget", "disable", "withdraw check"])(
  "refreshes the turn when a second device chooses %s during a note read",
  (action) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* fs.makeTempDirectoryScoped();
      const reading = yield* Deferred.make<void>();
      const resume = yield* Deferred.make<void>();
      yield* Effect.gen(function* () {
        const { bots, id, revision } = yield* learnedBots;
        const text = "Keep private shipping instructions.";
        const chat = thread({ id, revision, home: false, projectId: shop }, "racing");
        const check = action === "withdraw check";
        const saved = check
          ? yield* bots.changeLearned(
              { id, revision: 0 },
              {
                action: "accept",
                verify: Effect.void,
                access: (yield* bots.learnedAccess(id, shop))!.access,
                ref: savedCheck,
              },
              text,
            )
          : yield* bots.write({
              id,
              revision,
              type: "memory",
              change: { action: "remember", text, sourceThreadId: null, projectId: shop },
            });
        const preparation = yield* bots
          .prepareTurn({
            thread: chat,
            runId: RunId.make("in-flight"),
            query: "shipping",
            driver: "codex",
          })
          .pipe(Effect.forkChild({ startImmediately: true }));
        yield* Deferred.await(reading);
        if (check) {
          const { notes } = yield* bots.readLearned(id);
          yield* bots.changeLearned(
            { id, revision: 1 },
            { action: "forget", version: notes[0]!.version },
          );
        } else if (action === "disable") {
          yield* bots.write({ id, revision: revision + 1, type: "enable", enabled: false });
        } else {
          if (typeof saved === "number" || !saved.noteVersion)
            return assert.fail("Missing saved note");
          yield* bots.write({
            id,
            revision: revision + 1,
            type: "memory",
            change: { action: "forget", version: saved.noteVersion },
          });
        }
        yield* Deferred.succeed(resume, undefined);
        if (action === "disable") {
          assert.equal((yield* Effect.flip(Fiber.join(preparation))).code, "disabled");
          assert.isNull(yield* bots.lastTurn(chat.id));
          return;
        }
        assert.notInclude(yield* Fiber.join(preparation), text);
        assert.deepEqual((yield* bots.lastTurn(chat.id))?.versions, []);
      }).pipe(
        Effect.provide(botLayer(root)),
        Effect.provideService(FileSystem.FileSystem, {
          ...fs,
          readFileString: (path, encoding) =>
            fs
              .readFileString(path, encoding)
              .pipe(
                Effect.tap(() =>
                  path.endsWith("MEMORY.md")
                    ? Deferred.succeed(reading, undefined).pipe(
                        Effect.andThen(Deferred.await(resume)),
                      )
                    : Effect.void,
                ),
              ),
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live(
  "merges repeat suggestions only inside their original bot and scope before applying the queue limit",
  () =>
    Effect.gen(function* () {
      const root = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
      yield* Effect.gen(function* () {
        const bots = yield* Bots.BotService;
        const created = yield* bots.write({ type: "create", profile: base });
        const chat = thread({ ...created, home: false, projectId }, "first");
        const second = thread({ ...created, home: false, projectId }, "second");
        const text = "Prefer short reports.";
        const input = { scope: "project" as const, text };
        yield* bots.suggest(chat, input);
        const original = yield* bots.get(created.id);
        const first = original.notes[0]!;
        const repeated = yield* bots.suggest(second, { ...input, text: "prefer   short reports" });
        assert.isTrue(repeated.pending);
        assert.deepEqual(yield* bots.get(created.id), original);
        const other = thread({ ...created, home: false, projectId: otherId }, "other");
        yield* bots.suggest(other, input);
        yield* bots.suggest(chat, { ...input, scope: "bot" });
        const before = yield* bots.get(created.id);
        assert.lengthOf(before.notes, 3);
        yield* bots.write({
          type: "memory",
          id: created.id,
          revision: before.revision,
          change: {
            action: "remember",
            version: first.version,
            projectId,
            sourceThreadId: null,
            text,
          },
        });
        assert.isFalse((yield* bots.suggest(second, input)).pending);
        const active = (yield* bots.get(created.id)).notes[0]!;
        assert.equal(active.sourceThreadId, chat.id);
        assert.equal(active.status, "active");
        yield* Effect.all(
          [
            bots.suggest(second, { ...input, text: "Use C#" }),
            bots.suggest(chat, { ...input, text: "Use C#" }),
          ],
          { concurrency: 2 },
        );
        yield* bots.suggest(chat, { ...input, text: "Use C++" });
        for (let i = 0; i < 8; i++)
          yield* bots.suggest(chat, { ...input, text: "Check item " + i });
        const full = yield* bots.get(created.id);
        assert.lengthOf(
          full.notes.filter((note) => note.status === "suggested"),
          12,
        );
        assert.isTrue((yield* bots.suggest(second, { ...input, text: "Use C#" })).pending);
        assert.equal(
          (yield* Effect.flip(bots.suggest(chat, { ...input, text: "Something else" }))).code,
          "denied",
        );
        assert.deepEqual(yield* bots.get(created.id), full);
      }).pipe(Effect.provide(botLayer(root)));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live(
  "deletes only the confirmed archived teammate version and finishes interrupted file removal",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* fs.makeTempDirectoryScoped();
      const path = yield* Path.Path;
      const saved = yield* Effect.gen(function* () {
        const bots = yield* Bots.BotService;
        const { stateDir } = yield* ServerConfig;
        const lead = yield* bots.write({ type: "create", profile: base });
        const scout = yield* bots.write({
          type: "addTeammate",
          lead,
          role: "Test",
          profile: { ...base, kind: "coding", memoryMode: "manual" },
        });
        const remember = (bot: BotWriteResult, text: string) =>
          bots.write({
            ...bot,
            leadId: lead.id,
            type: "memory",
            change: {
              action: "remember",
              sourceThreadId: null,
              projectId,
              text,
              ...(bot.noteVersion && { version: bot.noteVersion }),
            },
          });
        const first = yield* remember(scout, "Old note");
        const version = first.noteVersion!;
        const remove = (bot: BotWriteResult, leadId = lead.id) =>
          bots.write({
            ...bot,
            leadId,
            type: "memory",
            change: { action: "delete", version },
          });
        assert.strictEqual((yield* Effect.flip(remove(first))).code, "conflict");
        const second = yield* remember(first, "Current note");
        assert.strictEqual((yield* Effect.flip(remove(second, scout.id))).code, "denied");
        assert.strictEqual((yield* Effect.flip(remove(first))).code, "conflict");
        const folder = path.join(stateDir, "bots", scout.id, version);
        const file = path.join(folder, "MEMORY.md");
        const sibling = path.join(folder, "local.txt");
        yield* fs.writeFileString(sibling, "Keep me");
        assert.strictEqual(yield* fs.readFileString(file), "Old note");
        const removed = yield* remove(second);
        assert.isFalse(yield* fs.exists(file));
        assert.strictEqual(yield* fs.readFileString(sibling), "Keep me");
        assert.strictEqual((yield* Effect.flip(remove(removed))).code, "conflict");
        assert.strictEqual(
          (yield* Effect.flip(
            bots.write({
              ...removed,
              leadId: lead.id,
              type: "memory",
              change: { action: "restore", version },
            }),
          )).code,
          "conflict",
        );
        const sql = yield* SqlClient.SqlClient;
        assert.isEmpty(yield* sql`SELECT * FROM bot_memory_deletions`);
        // Crash just after the profile and cleanup record commit, before unlink.
        yield* fs.writeFileString(file, "Old note");
        yield* sql`INSERT INTO bot_memory_deletions (bot_id, version) VALUES (${scout.id}, ${version})`;
        return { lead, scout, file };
      }).pipe(Effect.provide(botLayer(root)), Effect.scoped);
      yield* Effect.gen(function* () {
        const bots = yield* Bots.BotService;
        const document = yield* bots.get(saved.scout.id, saved.lead.id);
        assert.deepEqual(
          document.notes.map((note) => note.text),
          ["Current note"],
        );
        assert.isFalse(yield* fs.exists(saved.file));
        const sql = yield* SqlClient.SqlClient;
        assert.isEmpty(yield* sql`SELECT * FROM bot_memory_deletions`);
      }).pipe(Effect.provide(botLayer(root)), Effect.scoped);
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.live("keeps a content-free memory change beside the right chat turn after restart", () =>
  Effect.gen(function* () {
    const root = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    const saved = yield* Effect.gen(function* () {
      const bots = yield* Bots.BotService;
      const created = yield* bots.write({ type: "create", profile: base });
      const unrelated = yield* bots.write({ type: "create", profile: { ...base, name: "Other" } });
      const cue = thread({ ...created, home: false, projectId }, "cue");
      const shop = thread({ ...created, home: false, projectId: otherId }, "shop");
      const prepare = (chat: typeof cue, run: string) =>
        bots.prepareTurn({
          thread: chat,
          runId: RunId.make(run),
          driver: "codex",
          query: "Which prefix?",
        });
      yield* prepare(cue, "cue1");
      yield* prepare(shop, "shop1");
      const change = {
        action: "remember" as const,
        projectId,
        text: "Secret Cue prefix",
        sourceThreadId: null,
      };
      const note = yield* bots.write({
        ...created,
        type: "memory",
        change,
        activityThreadId: shop.id,
      });
      yield* bots.write({ ...unrelated, type: "memory", change, activityThreadId: cue.id });
      assert.isEmpty((yield* bots.lastTurn(shop.id, created.id))?.memoryChanges ?? []);
      assert.isEmpty((yield* bots.lastTurn(cue.id, created.id))?.memoryChanges ?? []);
      const version = note.noteVersion!;
      const hidden = yield* bots.write({
        ...note,
        type: "memory",
        activityThreadId: cue.id,
        change: { action: "forget", version },
      });
      const restored = yield* bots.write({
        ...hidden,
        type: "memory",
        activityThreadId: cue.id,
        change: { action: "restore", version },
      });
      yield* prepare(cue, "cue2");
      const edited = yield* bots.write({
        ...restored,
        type: "memory",
        activityThreadId: cue.id,
        change: { ...change, version, text: "Other Cue prefix" },
      });
      assert.strictEqual(
        (yield* Effect.flip(
          bots.write({
            ...restored,
            type: "memory",
            activityThreadId: cue.id,
            change: { action: "forget", version },
          }),
        )).code,
        "conflict",
      );
      yield* prepare(cue, "cue3");
      return { cue, edited, unrelated };
    }).pipe(Effect.provide(botLayer(root)), Effect.scoped);
    yield* Effect.gen(function* () {
      const bots = yield* Bots.BotService;
      const { cue, edited, unrelated } = saved;
      assert.isUndefined((yield* bots.lastTurn(cue.id))?.memoryChanges);
      assert.isUndefined((yield* bots.lastTurn(cue.id, unrelated.id))?.memoryChanges);
      const info = yield* bots.lastTurn(cue.id, edited.id);
      const history = info?.memoryChanges ?? [];
      assert.strictEqual(info?.runId, "cue3");
      assert.deepEqual(
        history.map(({ runId, action }) => [runId, action]),
        [
          ["cue2", "remember"],
          ["cue1", "restore"],
        ],
      );
      for (const item of history)
        assert.sameMembers(Object.keys(item), ["runId", "action", "createdAt"]);
    }).pipe(Effect.provide(botLayer(root)), Effect.scoped);
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.live.each(["save", "dismiss"] as const)("learns per agent after three chats (%s)", (choice) =>
  Effect.gen(function* () {
    const root = yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped();
    yield* Effect.gen(function* () {
      const bots = yield* Bots.BotService;
      const sql = yield* SqlClient.SqlClient;
      const bot = yield* bots.write({ type: "create", profile: { ...base, kind: "coding" } });
      let index = 0;
      const run = Effect.fnUntraced(function* (
        id: string,
        project = projectId,
        mode = "success",
        owner: BotBinding = { ...bot, projectId: project, home: false },
      ) {
        const chat = thread(owner, id);
        const runId = RunId.make("run-" + ++index);
        const now = "2026-12-30T08:00:00.000Z";
        yield* bots.prepareTurn({ thread: chat, runId, query: "Adjust prices", driver: "codex" });
        yield* sql`INSERT OR IGNORE INTO orchestration_v2_projection_threads
          (thread_id,project_id,title,default_provider,runtime_mode,interaction_mode,created_at,updated_at,payload_json)
          VALUES (${id},${project},'test','codex','full-access','default',${now},${now},${JSON.stringify(chat)})`;
        yield* sql`INSERT INTO orchestration_v2_projection_runs
          (run_id,thread_id,ordinal,provider,status,requested_at,completed_at,payload_json)
          VALUES (${runId},${id},${index},'codex','completed',${now},${now},'{}')`;
        const payload = JSON.stringify({
          input: "pytest private_path",
          output: "sensitive\n3 passed in 0.1s",
          exitCode: mode === "failed" ? 1 : 0,
        });
        yield* sql`INSERT INTO orchestration_v2_projection_turn_items
          (turn_item_id,thread_id,run_id,ordinal,type,status,updated_at,payload_json)
          VALUES (${runId + "-test"},${id},${runId},${index * 3},'command_execution','completed',${now},${payload}),
            (${runId + "-edit"},${id},${runId},${index * 3 + (mode === "stale" ? 1 : -1)},'file_change','completed',${now},'{}')`;
        yield* bots.observePractice(chat, runId);
        yield* bots.observePractice(chat, runId);
      });
      yield* sql`INSERT INTO bot_checks (bot_id,revision,payload) VALUES (${bot.id},1,'{"revision":1,"paused":true,"notes":[]}')`;
      yield* run("paused");
      yield* sql`DELETE FROM bot_checks WHERE bot_id=${bot.id}`;
      yield* run("removed");
      yield* sql`UPDATE orchestration_v2_projection_threads SET deleted_at='2026-12-31' WHERE thread_id='removed'`;
      yield* run("first");
      yield* run("first");
      yield* run("another", otherId);
      yield* run("failed", projectId, "failed");
      yield* run("late", projectId, "stale");
      yield* run("second");
      assert.isEmpty((yield* bots.get(bot.id)).notes);
      yield* run("third");
      const { notes, revision } = yield* bots.get(bot.id);
      assert.lengthOf(notes, 1);
      const note = notes[0]!;
      assert.deepInclude(note, { projectId, status: "suggested", use: "always" });
      assert.deepEqual(
        note.procedure?.evidence.map((r) => r.threadId),
        ["third", "second", "first"],
      );
      assert.equal(note.procedure?.runner, "pytest");
      const rows = yield* sql`SELECT info_json FROM bot_turns`;
      assert.notMatch(JSON.stringify([rows, notes]), /sensitive|private_path/);
      if (choice === "save") {
        const accepted = yield* bots.write({
          id: bot.id,
          revision,
          type: "memory",
          change: {
            action: "remember",
            version: note.version,
            projectId,
            sourceThreadId: null,
            text: note.text,
          },
        });
        const other = yield* bots.write({
          type: "create",
          profile: { ...base, kind: "bot", name: "Loopy" },
        });
        const recall = (binding: BotBinding, id: string) =>
          bots.prepareTurn({
            thread: thread(binding, id),
            runId: RunId.make("again-" + id),
            query: "Update the checkout page",
            driver: "codex",
          });
        const lead = { ...accepted, projectId, home: false };
        assert.include(yield* recall(lead, "authorized"), note.text);
        assert.notInclude(yield* recall({ ...lead, projectId: otherId }, "elsewhere"), note.text);
        for (const owner of [accepted, other]) {
          const member = yield* bots.write({
            type: "addTeammate",
            lead: owner,
            role: "Test",
            profile: { ...base, kind: "coding", memoryMode: "manual", name: "Scout" },
          });
          const binding = yield* bots.bind({
            selection: { id: member.id, leadId: owner.id, home: false },
            projectId,
            driver: "codex",
          });
          for (const n of [1, 2, 3]) yield* run(`${member.id}-${n}`, projectId, "success", binding);
          assert.isEmpty((yield* bots.get(member.id, owner.id)).notes);
          assert.notInclude(yield* recall(binding, member.id), note.text);
          assert.equal(
            (yield* Effect.flip(
              bots.write({
                ...member,
                type: "memory",
                leadId: owner.id,
                change: { action: "forget", version: accepted.noteVersion! },
              }),
            )).code,
            "conflict",
          );
        }
        const saved = yield* bots.get(bot.id);
        assert.deepEqual(saved.notes[0]?.procedure, note.procedure);
        assert.include(yield* recall(lead, "still-authorized"), note.text);
        return;
      }
      yield* bots.write({
        id: bot.id,
        revision,
        type: "memory",
        change: { action: "dismiss", version: note.version },
      });
      yield* run("fourth");
      assert.isEmpty((yield* bots.get(bot.id)).notes);
    }).pipe(Effect.provide(botLayer(root)));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
