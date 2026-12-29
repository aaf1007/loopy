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
          grants: [],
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
