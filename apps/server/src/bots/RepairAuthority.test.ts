import { assert, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  supportsRepair,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  ThreadLeadError,
  type RepairProposal,
  type ServerProvider,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Stream from "effect/Stream";
import * as Config from "../config.ts";
import { ProjectStoreV2, type ProjectRow } from "../orchestration-v2/ProjectStore.ts";
import { OrchestrationEventStore } from "../persistence/OrchestrationEventStore.ts";
import { ManagedProjectFolders } from "../project/ManagedProjectFolders.ts";
import { ThreadLeads } from "../project/ThreadLeads.ts";
import { ProviderRegistry } from "../provider/ProviderRegistry.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { BotService } from "./BotService.ts";
import { make } from "./RepairAuthority.ts";
import { learnedBots, learnedLayer } from "./learned.testkit.ts";
import { proposal } from "./repair.testkit.ts";

const now = "2026-12-28T08:00:00.000Z";
const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "test" };
const provider: ServerProvider = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  enabled: true,
  installed: true,
  version: null,
  auth: { status: "authenticated" },
  status: "ready",
  checkedAt: now,
  skills: [],
  slashCommands: [],
  models: [{ name: "Test", slug: "test", isCustom: false, capabilities: null }],
};
const projectId = ProjectId.make("cart");
const project: ProjectRow = {
  projectId,
  title: "Cart",
  hasCustomTitle: true,
  workspaceRoot: "/repo",
  defaultModelSelection: null,
  defaultThreadEnvMode: null,
  autoPull: false,
  faviconPath: null,
  projectIcon: null,
  scripts: [],
  trackedFolders: [],
  archivedAt: null,
  pinnedAt: null,
  createdAt: now,
  updatedAt: now,
  deletedAt: null,
};
const lead = {
  threadId: ThreadId.make("lead"),
  projectId,
  goal: "Launch",
  revision: 1,
  completed: false,
  linkedThreadIds: [],
};
const origin = { kind: "thread", threadId: lead.threadId, leadRevision: lead.revision } as const;
const worker = { id: "e1530873-9326-4bbc-8e73-d83991796c93", revision: 1 };
const request: RepairProposal = {
  projectId,
  origin,
  modelSelection,
  worker,
  task: "Fix cart",
  screenshot: null,
  check: null,
};

it("requires an enabled signed-in model, with Replay confined to development", () => {
  const supports = (overrides: Partial<ServerProvider>) =>
    supportsRepair({ ...provider, ...overrides }, "test", false);
  assert.isTrue(supports({}));
  assert.isTrue(supports({ driver: ProviderDriverKind.make("claudeAgent") }));
  assert.isFalse(supports({ enabled: false }));
  assert.isFalse(supports({ installed: false }));
  assert.isFalse(supports({ supportedRuntimeModes: ["full-access"] }));
  assert.isFalse(supports({ models: [] }));
  assert.isFalse(supports({ auth: { status: "unknown" } }));
  const replay = {
    ...provider,
    instanceId: ProviderInstanceId.make("devReplay"),
    driver: ProviderDriverKind.make("acpRegistry"),
  };
  assert.isFalse(supports(replay));
  assert.isTrue(supportsRepair(replay, "test", true));
});

it.effect("pins provider and bot identity, rejecting changed scopes and completed Leads", () => {
  let account = "one";
  let completed = false;
  let readFailed = false;
  const layer = Layer.mergeAll(
    Config.layerTest(import.meta.dirname, { prefix: "project-repair-" }).pipe(
      Layer.provide(NodeServices.layer),
    ),
    Layer.mock(OrchestrationEventStore)({ latestApplicationSequence: Effect.succeed(0) }),
    Layer.mock(ManagedProjectFolders)({
      namedProjectsRoot: "/projects",
      isScratchProject: () => Effect.succeed(false),
    }),
    Layer.mock(ProjectStoreV2)({ get: () => Effect.succeedSome(project) }),
    Layer.mock(BotService)({
      subscribe: Stream.empty,
      get: () =>
        Effect.succeed({
          ...worker,
          name: "Bolt",
          avatar: "Bolt" as const,
          enabled: true,
          notes: [],
          memoryMode: "manual" as const,
          grants: [{ id: "13bf3d15-e610-42a5-9678-4617d5f1e204", revision: 1, tools: ["read"] }],
          soul: "Fix it",
          modelSelection,
        }),
    }),
    Layer.mock(ThreadLeads)({
      subscribe: Stream.empty,
      read: Effect.suspend(() =>
        readFailed
          ? Effect.fail(new ThreadLeadError({ reason: "storage" }))
          : Effect.succeed({ revision: 1, leads: [{ ...lead, completed }] }),
      ),
    }),
    Layer.mock(ProviderRegistry)({
      getProviders: Effect.sync(() => [
        { ...provider, auth: { ...provider.auth, profileId: account } },
      ]),
    }),
    Layer.mock(ServerSettingsService)({
      getSettings: Effect.succeed(DEFAULT_SERVER_SETTINGS),
      streamChanges: Stream.empty,
    }),
  );
  return Effect.gen(function* () {
    const authority = yield* make;
    const first = yield* authority.access(request);
    assert.strictEqual(first.workerName, "Bolt");
    account = "two";
    assert.notEqual((yield* authority.access(request)).providerRevision, first.providerRevision);
    for (const input of [
      { worker: { ...worker, revision: 2 } },
      { task: "/logout" },
      { origin: { ...origin, leadRevision: 2 } },
      { projectId: ProjectId.make("other") },
      { modelSelection: { instanceId, model: "unknown" } },
    ]) {
      assert.isTrue(yield* Effect.isFailure(authority.access({ ...request, ...input })));
    }
    readFailed = true;
    assert.strictEqual((yield* Effect.flip(authority.scope(origin, projectId))).code, "storage");
    readFailed = false;
    completed = true;
    assert.strictEqual((yield* Effect.flip(authority.scope(origin, projectId))).code, "denied");
    assert.isTrue(yield* Effect.isFailure(authority.access(request)));
  }).pipe(Effect.provide(layer));
});

const workLayer = Layer.mergeAll(
  learnedLayer,
  Layer.mock(OrchestrationEventStore)({
    latestApplicationSequence: Effect.succeed(0),
    streamProjectedApplicationEvents: () => Stream.never,
  }),
  Layer.mock(ManagedProjectFolders)({
    namedProjectsRoot: "/projects",
    isScratchProject: () => Effect.succeed(false),
  }),
  Layer.mock(ProjectStoreV2)({ get: () => Effect.succeedSome(project) }),
  Layer.mock(ThreadLeads)({ subscribe: Stream.empty }),
  Layer.mock(ProviderRegistry)({ getProviders: Effect.succeed([provider]) }),
  Layer.mock(ServerSettingsService)({
    getSettings: Effect.succeed(DEFAULT_SERVER_SETTINGS),
    streamChanges: Stream.empty,
  }),
);

it.effect(
  "keeps the original watch and worker through note review, but never through revocation",
  () =>
    Effect.gen(function* () {
      const { bots, id, revision, other } = yield* learnedBots;
      const owner = { kind: "home", id, revision } as const;
      const worker = { id: other, revision: 1 };
      const job = {
        ...proposal,
        origin: owner,
        projectId,
        workspaceRoot: project.workspaceRoot,
        worker,
        modelSelection,
      };
      const service = yield* make;
      yield* service.access(job);
      const cue = ProjectId.make("cue");
      const threadId = ThreadId.make("cue-edit");
      for (const ref of [owner, worker]) {
        const bot = yield* bots.bind({
          selection: { id: ref.id, home: false },
          projectId: cue,
          driver: "codex",
        });
        yield* bots.suggest(
          {
            id: threadId,
            bot,
            projectId: cue,
            archivedAt: null,
            deletedAt: null,
            lineage: { relationshipToParent: null, parentThreadId: null, rootThreadId: threadId },
          },
          { scope: "project", text: "Keep the caption timing." },
        );
        yield* service.scope(owner, projectId);
        yield* service.visible(job);
        const changed = yield* bots.get(ref.id);
        assert.strictEqual(changed.revision, 2);
        assert.strictEqual((yield* Effect.flip(bots.requireRevision(ref))).code, "conflict");
        yield* bots.write({
          type: "memory",
          id: ref.id,
          revision: changed.revision,
          change: { action: "dismiss", version: changed.notes[0]!.version },
        });
        yield* service.access(job);
        const fresh = yield* bots.bind({
          selection: { id: ref.id, home: false },
          projectId,
          driver: "codex",
          expectedRevision: ref.revision,
        });
        assert.strictEqual(fresh.revision, 3);
      }
      const off = yield* bots.write({ type: "enable", id: other, revision: 3, enabled: false });
      assert.strictEqual((yield* Effect.flip(service.visible(job))).code, "disabled");
      yield* bots.write({ type: "enable", ...off, enabled: true });
      assert.strictEqual((yield* Effect.flip(service.visible(job))).code, "conflict");
      assert.isTrue(yield* Effect.isFailure(service.access(job)));
      yield* bots.write({
        type: "update",
        id,
        revision: 3,
        profile: {
          name: "Bolt",
          avatar: "Bolt",
          modelSelection: null,
          memoryMode: "ask",
          enabled: true,
          grants: [],
          soul: "New role",
        },
      });
      assert.strictEqual((yield* Effect.flip(service.scope(owner, projectId))).code, "conflict");
    }).pipe(Effect.provide(workLayer)),
);
