import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  AgentSettingsChangeId,
  type AgentSettingsChangeSource,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  CommandId,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { TestClock } from "effect/testing";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import * as McpToolAccessTestkit from "../mcp/McpToolAccess.testkit.ts";
import * as EnvironmentHandlers from "../mcp/toolkits/environment/handlers.ts";
import { EnvironmentToolkit } from "../mcp/toolkits/environment/tools.ts";
import * as ProjectHandlers from "../mcp/toolkits/project/handlers.ts";
import { ProjectToolkit } from "../mcp/toolkits/project/tools.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as RuntimeLayer from "../orchestration-v2/runtimeLayer.ts";
import * as ThreadCommandExecutor from "../orchestration-v2/ThreadCommandExecutor.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ProjectEnrichmentService from "../project/ProjectEnrichmentService.ts";
import * as ProjectFaviconResolver from "../project/ProjectFaviconResolver.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as RepositoryIdentityResolver from "../project/RepositoryIdentityResolver.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as AgentSettingsChanges from "./AgentSettingsChanges.ts";

const environmentId = EnvironmentId.make("environment:agent-settings");
const threadId = ThreadId.make("thread:agent-settings");
const projectId = ProjectId.make("project:agent-settings");
const source: AgentSettingsChangeSource = { type: "thread", threadId };
const everyScope = [
  AuthOrchestrationReadScope,
  AuthOrchestrationOperateScope,
  AuthSettingsWriteScope,
];
const encodeJson = Schema.encodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

const layerProjects = (checkingFolder: Effect.Effect<void>) =>
  RuntimeLayer.layerProjectService.pipe(
    Layer.provideMerge(ProjectEnrichmentService.layer),
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(WorkspacePaths.WorkspacePaths, {
          normalizeWorkspaceRoot: (workspaceRoot) => checkingFolder.pipe(Effect.as(workspaceRoot)),
          resolveRelativePathWithinRoot: ({ workspaceRoot, relativePath }) =>
            Effect.succeed({ absolutePath: `${workspaceRoot}/${relativePath}`, relativePath }),
        }),
        Layer.succeed(RepositoryIdentityResolver.RepositoryIdentityResolver, {
          resolve: () => Effect.succeed(null),
        }),
        Layer.succeed(ProjectFaviconResolver.ProjectFaviconResolver, {
          invalidate: () => Effect.void,
          resolvePath: () => Effect.succeed(null),
        }),
      ),
    ),
  );

const layerTestWith = (checkingFolder: Effect.Effect<void>) =>
  AgentSettingsChanges.layer.pipe(
    Layer.provideMerge(layerProjects(checkingFolder)),
    Layer.provideMerge(ProjectStore.layer),
    Layer.provideMerge(
      ServerSettings.layer.pipe(
        Layer.provide(ServerSecretStore.layer),
        Layer.provide(ManagedPolicy.layerTest()),
      ),
    ),
    Layer.provideMerge(
      Layer.mergeAll(
        ThreadCommandExecutor.layer,
        McpToolAccessTestkit.liveThreadsLayer,
        Layer.mock(ServerEnvironment.ServerEnvironment)({
          getDescriptor: Effect.succeed({
            environmentId,
            label: "Test",
            platform: { os: "linux", arch: "x64" },
            serverVersion: "0.0.0",
            capabilities: { repositoryIdentity: false },
          }),
        }),
        Layer.succeed(McpInvocationContext.McpInvocationContext, {
          environmentId,
          requestNamespace: "provider:agent-settings",
          thread: {
            threadId,
            providerSessionId: "provider:agent-settings",
            providerInstanceId: ProviderInstanceId.make("codex"),
          },
          client: undefined,
          capabilities: new Set(["orchestration" as const]),
          issuedAt: 0,
        }),
      ),
    ),
    Layer.provideMerge(Layer.fresh(SqlitePersistence.layerMemory)),
    Layer.provideMerge(
      Layer.fresh(ServerConfig.layerTest(process.cwd(), { prefix: "agent-settings-test-" })),
    ),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );

const layerTest = layerTestWith(Effect.void);

const script = (command: string) => ({
  id: "deploy",
  name: "Deploy",
  command,
  icon: "play" as const,
  runOnWorktreeCreate: false,
});

const command = Effect.flatMap(SecureRandom.SecureRandom, (random) =>
  Effect.map(random.uuidV4(), (id) => CommandId.make(id)),
);

const createProject = Effect.gen(function* () {
  const projects = yield* ProjectService.ProjectService;
  yield* projects.create({
    commandId: yield* command,
    projectId,
    title: "Original",
    workspaceRoot: "/work/original",
    scripts: [script("deploy --token OLD-SECRET")],
  });
});
const storedProject = Effect.gen(function* () {
  const store = yield* ProjectStore.ProjectStoreV2;
  return ProjectStore.projectSettings(Option.getOrThrow(yield* store.get(projectId)));
});
const byHand = (input: Omit<ProjectService.ProjectUpdateInput, "commandId" | "projectId">) =>
  Effect.gen(function* () {
    const projects = yield* ProjectService.ProjectService;
    return yield* projects.update({ commandId: yield* command, projectId, ...input });
  });
const byAgent = (input: Omit<ProjectService.ProjectUpdateInput, "commandId" | "projectId">) =>
  Effect.gen(function* () {
    const changes = yield* AgentSettingsChanges.AgentSettingsChanges;
    return yield* changes.updateProject({ commandId: yield* command, projectId, ...input }, source);
  });

const pending = (scopes: ReadonlyArray<(typeof everyScope)[number]> = everyScope) =>
  Effect.flatMap(AgentSettingsChanges.AgentSettingsChanges, (changes) =>
    changes.pending(scopes).pipe(Stream.runHead, Effect.map(Option.getOrThrow)),
  );
const newest = Effect.map(pending(), (list) => list.at(-1)!);
const undo = (changeId: AgentSettingsChangeId, scopes = everyScope) =>
  Effect.flatMap(AgentSettingsChanges.AgentSettingsChanges, (changes) =>
    changes.undo({ changeId, scopes }),
  );
const keep = (changeId: AgentSettingsChangeId, scopes = everyScope) =>
  Effect.flatMap(AgentSettingsChanges.AgentSettingsChanges, (changes) =>
    changes.keep({ changeId, scopes }),
  );

it.effect("a project update an agent makes is shown without its commands and can be undone", () =>
  Effect.gen(function* () {
    yield* createProject;
    const before = yield* storedProject;
    const toolkit = yield* ProjectToolkit.pipe(
      Effect.provide(McpToolAccess.HandlersLayer.layer(ProjectHandlers.layer)),
    );

    const reply = yield* toolkit
      .handle("t3_project_update", {
        projectId,
        title: "Renamed",
        archived: true,
        scripts: [script("deploy --token NEW-SECRET")],
        defaultModelSelection: {
          instanceId: ProviderInstanceId.make("codex"),
          model: "gpt-5",
          options: [{ id: "reasoningEffort", value: "OPTION-SECRET" }],
        },
      })
      .pipe(Stream.unwrap, Stream.runCollect);
    assert.isFalse(reply.at(-1)?.isFailure);
    assert.notInclude(encodeJson(reply.at(-1)?.encodedResult), "OLD-SECRET");

    const list = yield* pending();
    assert.lengthOf(list, 1);
    assert.notMatch(encodeJson(list), /SECRET/);
    const [change] = list;
    assert.deepEqual(change?.source, source);
    assert.deepEqual(change?.target, { type: "project", projectId, title: "Renamed" });
    assert.deepEqual(change?.fields, [
      {
        field: "title",
        before: { type: "text", text: "Original" },
        after: { type: "text", text: "Renamed" },
      },
      {
        field: "defaultModelSelection",
        before: { type: "unset" },
        after: { type: "model", instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
        hiddenChange: true,
      },
      {
        field: "scripts",
        before: { type: "list", items: ["Deploy"], total: 1 },
        after: { type: "list", items: ["Deploy"], total: 1 },
        hiddenChange: true,
        editedItems: ["Deploy"],
      },
      {
        field: "archivedAt",
        before: { type: "toggle", on: false },
        after: { type: "toggle", on: true },
      },
    ]);

    assert.deepEqual(yield* undo(change!.id), { changedSince: 0 });
    assert.deepEqual(yield* storedProject, before);
    assert.deepEqual(yield* pending(), []);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a preference update an agent makes is undone without touching later edits", () =>
  Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService;
    yield* settings.start;
    yield* settings.updateSettings({
      backgroundActivity: {
        profile: "custom",
        baseProfile: "balanced",
        overrides: { automaticGitFetchInterval: Duration.minutes(17), pauseWhenOnBattery: true },
      },
      sourceControlWritingStyle: { mode: "custom", customInstructions: "OLD-INSTRUCTIONS" },
    });
    const before = yield* settings.getSettings;
    const toolkit = yield* EnvironmentToolkit.pipe(
      Effect.provide(McpToolAccess.HandlersLayer.layer(EnvironmentHandlers.layer)),
    );

    const reply = yield* toolkit
      .handle("t3_environment_preferences_update", {
        backgroundActivity: { profile: "performance" },
        sourceControlWritingStyle: { customInstructions: "NEW-INSTRUCTIONS!" },
      })
      .pipe(Stream.unwrap, Stream.runCollect);
    assert.isFalse(reply.at(-1)?.isFailure);
    assert.notInclude(encodeJson(reply.at(-1)?.encodedResult), "OLD-INSTRUCTIONS");

    const change = yield* newest;
    assert.deepEqual(change.target, { type: "environment" });
    assert.deepEqual(change.fields, [
      {
        field: "backgroundActivity",
        before: { type: "choice", value: "custom" },
        after: { type: "choice", value: "performance" },
      },
      {
        field: "sourceControlWritingStyle.customInstructions",
        before: { type: "hidden-text", characters: 16 },
        after: { type: "hidden-text", characters: 17 },
      },
    ]);

    yield* settings.updateSettings({
      newWorktreesStartFromOrigin: !before.newWorktreesStartFromOrigin,
      sourceControlWritingStyle: { mode: "conventional_commits" },
    });
    assert.deepEqual(yield* undo(change.id), { changedSince: 0 });

    const after = yield* settings.getSettings;
    assert.deepEqual(after.backgroundActivity, before.backgroundActivity);
    assert.deepEqual(after.automaticGitFetchInterval, Duration.minutes(17));
    assert.deepEqual(after.sourceControlWritingStyle, {
      ...before.sourceControlWritingStyle,
      mode: "conventional_commits",
    });
    assert.equal(after.newWorktreesStartFromOrigin, !before.newWorktreesStartFromOrigin);
    assert.deepEqual(yield* pending(), []);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("Undo leaves a setting that changed again, says so, and works once it is back", () =>
  Effect.gen(function* () {
    yield* createProject;
    yield* byAgent({ title: "Agent", autoPull: true });
    yield* byHand({ title: "Human", faviconPath: "icon.svg" });
    const { id } = yield* newest;

    assert.deepEqual(yield* undo(id), { changedSince: 1 });
    const partly = yield* storedProject;
    assert.equal(partly.title, "Human");
    assert.isFalse(partly.autoPull);
    assert.equal(partly.faviconPath, "icon.svg");
    assert.deepEqual((yield* newest).fields, [
      {
        field: "title",
        before: { type: "text", text: "Original" },
        after: { type: "text", text: "Agent" },
        changedSince: true,
      },
    ]);

    yield* byHand({ title: "Agent" });
    assert.deepEqual(yield* undo(id), { changedSince: 0 });
    assert.equal((yield* storedProject).title, "Original");
    assert.deepEqual(yield* pending(), []);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a rename that lands while Undo is about to write is kept", () =>
  Effect.gen(function* () {
    const checking = yield* Deferred.make<void>();
    const renamed = yield* Deferred.make<void>();
    const undoStarted = yield* Ref.make(false);
    // An Undo of a move checks the folder first, before it takes the project's lock.
    const checkingFolder = Effect.gen(function* () {
      if (!(yield* Ref.get(undoStarted))) return;
      yield* Deferred.succeed(checking, undefined);
      yield* Deferred.await(renamed);
    });
    yield* Effect.gen(function* () {
      yield* createProject;
      yield* byAgent({ title: "Agent", workspaceRoot: "/work/moved" });
      const { id } = yield* newest;

      yield* Ref.set(undoStarted, true);
      const undoing = yield* undo(id).pipe(Effect.forkChild);
      yield* Deferred.await(checking);
      yield* byHand({ title: "Human" });
      yield* Deferred.succeed(renamed, undefined);

      assert.deepEqual(yield* Fiber.join(undoing), { changedSince: 1 });
      const project = yield* storedProject;
      assert.equal(project.title, "Human");
      assert.equal(project.workspaceRoot, "/work/original");
    }).pipe(Effect.provide(layerTestWith(checkingFolder)));
  }),
);

it.effect("a preference saved by hand ahead of a waiting Undo is kept", () =>
  Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService;
    const changes = yield* AgentSettingsChanges.AgentSettingsChanges;
    yield* settings.start;
    yield* changes.updatePreferences({ defaultThreadEnvMode: "worktree" }, source);
    const { id } = yield* newest;

    const holding = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const holder = yield* settings
      .updateSettingsFrom(
        () => ({ enableProviderUpdateChecks: false }),
        () => Deferred.succeed(holding, undefined).pipe(Effect.andThen(Deferred.await(release))),
      )
      .pipe(Effect.forkChild);
    yield* Deferred.await(holding);
    // Both wait for the write above, in this order.
    const human = yield* settings
      .updateSettings({ defaultThreadEnvMode: "local" })
      .pipe(Effect.forkChild({ startImmediately: true }));
    const undoing = yield* undo(id).pipe(Effect.forkChild({ startImmediately: true }));
    yield* Deferred.succeed(release, undefined);
    yield* Fiber.join(holder);
    yield* Fiber.join(human);

    assert.deepEqual(yield* Fiber.join(undoing), { changedSince: 1 });
    assert.equal((yield* settings.getSettings).defaultThreadEnvMode, "local");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("two changes to one setting are undone newest first, whichever is tried first", () =>
  Effect.gen(function* () {
    yield* createProject;
    yield* byAgent({ title: "First" });
    yield* byAgent({ title: "Second" });
    const [first, second] = yield* pending();

    assert.deepEqual(yield* undo(first!.id), { changedSince: 1 });
    assert.equal((yield* storedProject).title, "Second");
    assert.deepEqual(yield* undo(second!.id), { changedSince: 0 });
    assert.equal((yield* storedProject).title, "First");
    assert.deepEqual(yield* undo(first!.id), { changedSince: 0 });
    assert.equal((yield* storedProject).title, "Original");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("an archive is matched by when it happened, and one that changes nothing is silent", () =>
  Effect.gen(function* () {
    yield* createProject;
    yield* TestClock.setTime(Date.parse("2026-11-01T10:00:00.000Z"));
    yield* byHand({ archived: true });
    const { archivedAt } = yield* storedProject;
    yield* TestClock.adjust("1 hour");

    yield* byAgent({ archived: true, title: "Original" });
    assert.deepEqual(yield* pending(), []);

    yield* byAgent({ archived: false });
    yield* undo((yield* newest).id);
    assert.equal((yield* storedProject).archivedAt, archivedAt);

    yield* byHand({ archived: false });
    yield* byAgent({ archived: true });
    const { id } = yield* newest;
    yield* TestClock.adjust("1 hour");
    yield* byHand({ archived: false });
    yield* byHand({ archived: true });
    assert.deepEqual(yield* undo(id), { changedSince: 1 });
    assert.isNotNull((yield* storedProject).archivedAt);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a change to a project that is gone stays until it is kept", () =>
  Effect.gen(function* () {
    yield* createProject;
    yield* byAgent({ title: "Agent" });
    const { id } = yield* newest;
    const projects = yield* ProjectService.ProjectService;
    yield* projects.delete({ commandId: yield* command, projectId, force: true });

    assert.propertyVal(yield* undo(id).pipe(Effect.flip), "reason", "project_missing");
    assert.lengthOf(yield* pending(), 1);
    yield* keep(id);
    assert.deepEqual(yield* pending(), []);
    assert.propertyVal(yield* keep(id).pipe(Effect.flip), "reason", "answered");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a move is not undone into a folder another project took, until it is free", () =>
  Effect.gen(function* () {
    yield* createProject;
    yield* byAgent({ workspaceRoot: "/work/moved" });
    const { id } = yield* newest;
    const projects = yield* ProjectService.ProjectService;
    const other = ProjectId.make("project:other");
    yield* projects.create({
      commandId: yield* command,
      projectId: other,
      title: "Other",
      workspaceRoot: "/work/original",
    });

    assert.propertyVal(yield* undo(id).pipe(Effect.flip), "reason", "folder_unavailable");
    assert.equal((yield* storedProject).workspaceRoot, "/work/moved");
    assert.lengthOf(yield* pending(), 1);

    yield* projects.delete({ commandId: yield* command, projectId: other, force: true });
    assert.deepEqual(yield* undo(id), { changedSince: 0 });
    assert.equal((yield* storedProject).workspaceRoot, "/work/original");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a session sees and answers only the changes it could make itself", () =>
  Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService;
    const changes = yield* AgentSettingsChanges.AgentSettingsChanges;
    yield* settings.start;
    yield* createProject;
    yield* byAgent({ title: "Agent" });
    yield* byAgent({ scripts: [script("echo hi")] });
    yield* changes.updatePreferences({ defaultThreadEnvMode: "worktree" }, source);
    const [title, scripts, preference] = yield* pending();
    const operate = [AuthOrchestrationReadScope, AuthOrchestrationOperateScope];
    const write = [AuthOrchestrationReadScope, AuthSettingsWriteScope];

    assert.deepEqual(yield* pending([AuthOrchestrationReadScope]), []);
    assert.deepEqual(yield* pending(operate), [title!]);
    assert.deepEqual(yield* pending(write), [preference!]);

    for (const [change, scopes] of [
      [title!, write],
      [scripts!, operate],
      [scripts!, write],
      [preference!, operate],
    ] as const)
      for (const answer of [undo, keep]) {
        const refused = yield* answer(change.id, [...scopes]).pipe(Effect.flip);
        assert.equal(refused._tag, "EnvironmentAuthorizationError");
      }
    assert.lengthOf(yield* pending(), 3);
    assert.equal((yield* storedProject).title, "Agent");
    assert.equal((yield* settings.getSettings).defaultThreadEnvMode, "worktree");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("one of two clients that answer at once is told it was answered", () =>
  Effect.gen(function* () {
    yield* createProject;
    yield* byAgent({ title: "Agent" });
    const { id } = yield* newest;
    const answers = yield* Effect.all([Effect.result(undo(id)), Effect.result(keep(id))], {
      concurrency: "unbounded",
    });
    assert.deepEqual(answers.map((answer) => answer._tag).toSorted(), ["Failure", "Success"]);
    assert.deepEqual(yield* pending(), []);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("pending changes survive a restart, and say how many older ones were let go", () =>
  Effect.gen(function* () {
    yield* createProject;
    yield* Effect.forEach(
      Array.from({ length: AgentSettingsChanges.MAX_PENDING_CHANGES + 2 }, (_, index) => index),
      (index) => byAgent({ title: `Title ${index}` }),
      { discard: true },
    );
    const list = yield* pending();
    assert.lengthOf(list, AgentSettingsChanges.MAX_PENDING_CHANGES);
    assert.equal(list[0]?.olderDropped, 2);
    assert.deepEqual(list[0]?.fields[0]?.before, { type: "text", text: "Title 1" });

    const restarted = yield* AgentSettingsChanges.make;
    const last = list.at(-1)!;
    assert.deepEqual(
      yield* restarted.pending(everyScope).pipe(Stream.runHead, Effect.map(Option.getOrThrow)),
      list,
    );
    assert.deepEqual(yield* restarted.undo({ changeId: last.id, scopes: everyScope }), {
      changedSince: 0,
    });
    assert.equal((yield* storedProject).title, `Title ${AgentSettingsChanges.MAX_PENDING_CHANGES}`);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("after a restart, Undo still puts back scripts, models, dates and intervals", () =>
  Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService;
    const changes = yield* AgentSettingsChanges.AgentSettingsChanges;
    const model = (value: string) => ({
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5",
      options: [{ id: "reasoningEffort", value }],
    });
    yield* settings.start;
    yield* createProject;
    yield* byHand({ archived: true, defaultModelSelection: model("low") });
    yield* settings.updateSettings({
      backgroundActivity: {
        profile: "custom",
        baseProfile: "balanced",
        overrides: { automaticGitFetchInterval: Duration.minutes(17) },
      },
    });
    const project = yield* storedProject;
    const preferences = yield* settings.getSettings;

    yield* byAgent({
      archived: false,
      defaultModelSelection: model("high"),
      scripts: [script("echo hi"), { ...script("echo there"), id: "test", name: "Test" }],
    });
    yield* changes.updatePreferences(
      {
        backgroundActivity: {
          profile: "custom",
          baseProfile: "performance",
          overrides: { automaticGitFetchInterval: Duration.minutes(3) },
        },
      },
      source,
    );
    yield* changes.updatePreferences(
      { newWorktreesStartFromOrigin: !preferences.newWorktreesStartFromOrigin },
      source,
    );
    const notices = yield* pending();
    assert.lengthOf(notices, 3);
    yield* settings.updateSettings({
      sourceControlWritingStyle: { mode: "conventional_commits" },
    });

    yield* Effect.gen(function* () {
      const restartedSettings = yield* ServerSettings.ServerSettingsService;
      yield* restartedSettings.start;
      const restarted = yield* AgentSettingsChanges.make;
      assert.deepEqual(
        yield* restarted.pending(everyScope).pipe(Stream.runHead, Effect.map(Option.getOrThrow)),
        notices,
      );
      for (const { id: changeId } of notices)
        assert.deepEqual(yield* restarted.undo({ changeId, scopes: everyScope }), {
          changedSince: 0,
        });
      assert.deepEqual(yield* storedProject, project);
      const restored = yield* restartedSettings.getSettings;
      assert.deepEqual(restored.backgroundActivity, preferences.backgroundActivity);
      assert.equal(restored.newWorktreesStartFromOrigin, preferences.newWorktreesStartFromOrigin);
      assert.equal(restored.sourceControlWritingStyle.mode, "conventional_commits");
    }).pipe(
      Effect.provide(
        Layer.fresh(ServerSettings.layer).pipe(
          Layer.provide(ServerSecretStore.layer),
          Layer.provide(ManagedPolicy.layerTest()),
        ),
      ),
    );
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a change that can't be saved is still shown and undone", () =>
  Effect.gen(function* () {
    yield* createProject;
    const sql = yield* SqlClient.SqlClient;
    yield* sql`DROP TABLE agent_settings_changes`;
    assert.equal((yield* byAgent({ title: "Agent" })).title, "Agent");
    assert.deepEqual(yield* undo((yield* newest).id), { changedSince: 0 });
    assert.equal((yield* storedProject).title, "Original");
  }).pipe(Effect.provide(layerTest)),
);
