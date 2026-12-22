import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  type ModelSelection,
  type OrchestratorMcpDelegateTaskInput,
  OrchestratorMcpTarget,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerSettings as ServerSettingsValue,
  ThreadId,
} from "@t3tools/contracts";
import type { DeepPartial } from "@t3tools/shared/Struct";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { CodexProviderCapabilitiesV2 } from "../orchestration-v2/Adapters/CodexAdapterV2.ts";
import * as CommandReceiptStore from "../orchestration-v2/CommandReceiptStore.ts";
import * as LegacyV1ThreadImporter from "../orchestration-v2/legacy/LegacyV1ThreadImporter.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../orchestration-v2/testkit/ProviderReplayHarness.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as RemoteDelegation from "../peer/RemoteDelegation.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import type { McpInvocationScope } from "./McpInvocationContext.ts";
import * as OrchestratorMcpService from "./OrchestratorMcpService.ts";

const parentThreadId = ThreadId.make("thread:role-defaults-parent");
const projectId = ProjectId.make("project:role-defaults");
const codex = ProviderInstanceId.make("codex");
const codexWork = ProviderInstanceId.make("codex-work");
const driver = ProviderDriverKind.make("codex");
const decodeTarget = Schema.decodeUnknownEffect(OrchestratorMcpTarget);

const scope: McpInvocationScope = {
  environmentId: EnvironmentId.make("environment:role-defaults"),
  requestNamespace: "provider-session:role-defaults",
  thread: {
    threadId: parentThreadId,
    providerSessionId: "provider-session:role-defaults",
    providerInstanceId: codex,
  },
  client: undefined,
  capabilities: new Set(["orchestration"]),
  issuedAt: 1,
};

const effort = (value: string) => ({ id: "reasoningEffort", value });
const parentSelection = {
  instanceId: codex,
  model: "gpt-5.4",
  options: [effort("high"), { id: "fastMode", value: true }],
} satisfies ModelSelection;
const strong = {
  instanceId: codexWork,
  model: "gpt-5.5",
  options: [effort("high")],
} satisfies ModelSelection;
const cheap = {
  instanceId: codex,
  model: "gpt-5.4-mini",
  options: [effort("low")],
} satisfies ModelSelection;

const provider = (
  instanceId: ProviderInstanceId,
  models: ReadonlyArray<string>,
): ServerProvider => ({
  instanceId,
  driver,
  enabled: true,
  installed: true,
  version: "test",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-12-22T00:00:00.000Z",
  models: models.map((slug) => ({
    slug,
    name: slug,
    isCustom: false,
    capabilities: {
      optionDescriptors: [
        {
          id: "reasoningEffort",
          label: "Reasoning",
          type: "select",
          options: [
            { id: "low", label: "Low" },
            { id: "high", label: "High" },
          ],
        },
        { id: "fastMode", label: "Fast", type: "boolean" },
      ],
    },
  })),
  slashCommands: [],
  skills: [],
});

/** A running parent on `parentSelection`, over the real orchestrator, settings and enablement. */
const withParent = <A, E>(
  options: {
    readonly settings?: DeepPartial<ServerSettingsValue>;
    readonly providers?: ReadonlyArray<ServerProvider>;
    readonly remoteDelegation?: Partial<RemoteDelegation.RemoteDelegation["Service"]>;
  },
  use: Effect.Effect<
    A,
    E,
    | Orchestrator.OrchestratorV2
    | OrchestratorMcpService.OrchestratorMcpService
    | ServerSettings.ServerSettingsService
  >,
) => {
  const providers = options.providers ?? [
    provider(codex, ["gpt-5.4", "gpt-5.4-mini"]),
    provider(codexWork, ["gpt-5.5"]),
  ];
  const layerRegistry = ProviderAdapterRegistry.layerFromAdapters(
    [codex, codexWork].map((instanceId) => ({
      instanceId,
      driver,
      getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
      planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
      openSession: () => Effect.die("No provider starts: the effect worker is off."),
    })),
  );
  const layerDatabase = SqlitePersistence.layerMemory;
  const layerOrchestrator = ProviderReplayHarness.layerWithRegistry(
    { name: "mcp-role-defaults" },
    layerRegistry,
    { databaseLayer: layerDatabase, runEffectWorker: false },
  );
  const layerSettings = ServerSettings.layerTest({
    providerInstances: {
      [codex]: { driver: "codex", enabled: true },
      [codexWork]: { driver: "codex", enabled: true },
    },
    ...options.settings,
  });
  const layerThreads = ThreadManagementService.layer.pipe(
    Layer.provideMerge(layerOrchestrator),
    Layer.provide(
      LegacyV1ThreadImporter.layer.pipe(
        Layer.provide(layerOrchestrator),
        Layer.provide(layerDatabase),
      ),
    ),
    Layer.provide(CommandReceiptStore.layer.pipe(Layer.provide(layerDatabase))),
    Layer.provideMerge(layerSettings),
  );
  const layerTest = OrchestratorMcpService.layer.pipe(
    Layer.provideMerge(layerThreads),
    Layer.provide(
      Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        layerRegistry,
        Layer.mock(ProviderRegistry.ProviderRegistry)({
          getProviders: Effect.succeed(providers),
          refreshInstance: () => Effect.succeed(providers),
        }),
        Layer.mock(ProjectService.ProjectService)({ getById: () => Effect.succeedNone }),
        Layer.mock(SecretRequests.SecretRequests)({}),
        Layer.mock(RemoteDelegation.RemoteDelegation)(options.remoteDelegation ?? {}),
        Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
        Layer.mock(ThreadLaunchService.ThreadLaunchService)({}),
        Layer.mock(GitVcsDriver.GitVcsDriver)({}),
      ),
    ),
  );
  return Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* orchestrator.dispatch({
      type: "thread.create",
      createdBy: "user",
      creationSource: "web",
      commandId: CommandId.make("parent:create"),
      threadId: parentThreadId,
      projectId,
      title: "Parent",
      modelSelection: parentSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
    });
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      createdBy: "user",
      creationSource: "web",
      commandId: CommandId.make("parent:start"),
      threadId: parentThreadId,
      messageId: MessageId.make("parent:message"),
      text: "Delegate the work.",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
    });
    return yield* use;
  }).pipe(Effect.provide(layerTest));
};

const delegate = Effect.fn("test.delegate")(function* (
  input: Partial<OrchestratorMcpDelegateTaskInput>,
) {
  const service = yield* OrchestratorMcpService.OrchestratorMcpService;
  return yield* service.delegateTask(scope, { task: "Do the work.", mode: "async", ...input });
});

/** What the child actually runs on, and what its details say about that choice. */
const delegated = Effect.fn("test.delegated")(function* (
  input: Partial<OrchestratorMcpDelegateTaskInput>,
) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const result = yield* delegate(input);
  const { subagents } = yield* orchestrator.getThreadProjection(parentThreadId);
  const task = subagents.find((candidate) => candidate.id === result.taskId)!;
  const child = yield* orchestrator.getThreadProjection(task.childThreadId!);
  assert.deepEqual(child.runs[0]!.modelSelection, task.modelSelection);
  assert.equal(result.modelSource, task.modelSource);
  return { selection: task.modelSelection, source: task.modelSource, role: task.role };
});

const taskCount = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  return (yield* orchestrator.getThreadProjection(parentThreadId)).subagents.length;
});

describe("delegated task role defaults", () => {
  it.effect("runs each role on its own default and leaves other tasks on the parent's model", () =>
    withParent(
      {
        settings: {
          delegatedImplementationModelSelection: strong,
          delegatedReviewModelSelection: cheap,
        },
      },
      Effect.gen(function* () {
        assert.deepEqual(yield* delegated({ role: "implementation" }), {
          selection: strong,
          source: "environment",
          role: "implementation",
        });
        assert.deepEqual(yield* delegated({ role: "review" }), {
          selection: cheap,
          source: "environment",
          role: "review",
        });
        for (const role of ["test", "general", undefined] as const) {
          assert.deepEqual(
            // The text names a configured role; only the `role` field may choose one.
            yield* delegated({ task: "Review the implementation.", ...(role ? { role } : {}) }),
            { selection: parentSelection, source: "parent", role },
          );
        }
      }),
    ),
  );

  it.effect("lets a project replace or turn off one role without touching the others", () =>
    withParent(
      {
        settings: {
          delegatedImplementationModelSelection: strong,
          delegatedTestModelSelection: cheap,
          delegatedReviewModelSelection: cheap,
          projectSettingsOverrides: {
            [projectId]: {
              delegatedReviewModelSelection: strong,
              delegatedTestModelSelection: null,
            },
          },
        },
      },
      Effect.gen(function* () {
        const settings = yield* ServerSettings.ServerSettingsService;
        const review = yield* delegated({ role: "review" });
        assert.deepEqual([review.selection, review.source], [strong, "project"]);
        const test = yield* delegated({ role: "test" });
        assert.deepEqual([test.selection, test.source], [parentSelection, "parent"]);
        const implementation = yield* delegated({ role: "implementation" });
        assert.deepEqual(
          [implementation.selection, implementation.source],
          [strong, "environment"],
        );

        yield* settings.updateSettings({ projectSettingsOverrides: { [projectId]: null } });
        const reset = yield* delegated({ role: "review" });
        assert.deepEqual([reset.selection, reset.source], [cheap, "environment"]);
        yield* settings.updateSettings({ delegatedReviewModelSelection: null });
        const cleared = yield* delegated({ role: "review" });
        assert.deepEqual([cleared.selection, cleared.source], [parentSelection, "parent"]);
      }),
    ),
  );

  it.effect("leaves every explicit target as it was", () =>
    withParent(
      { settings: { delegatedReviewModelSelection: strong } },
      Effect.gen(function* () {
        const cases = [
          { target: { providerInstanceId: codex }, expected: parentSelection },
          { target: { driverKind: driver }, expected: parentSelection },
          {
            target: { model: "gpt-5.4-mini" },
            expected: { instanceId: codex, model: "gpt-5.4-mini" },
          },
          {
            target: { options: { reasoningEffort: "low" } },
            expected: {
              ...parentSelection,
              options: [effort("low"), { id: "fastMode", value: true }],
            },
          },
          { target: { options: [] }, expected: { ...parentSelection, options: [] } },
        ];
        for (const { target, expected } of cases) {
          assert.deepEqual(
            yield* delegated({ role: "review", target: yield* decodeTarget(target) }),
            { selection: expected, source: "requested", role: "review" },
            JSON.stringify(target),
          );
        }
        // Naming where to run is not a model choice.
        const here = yield* delegated({
          role: "review",
          target: { environmentId: scope.environmentId },
        });
        assert.deepEqual([here.selection, here.source], [strong, "environment"]);
      }),
    ),
  );

  it.effect("does not add the parent's options to a default on the parent's own model", () =>
    withParent(
      {
        settings: {
          delegatedReviewModelSelection: { instanceId: codex, model: "gpt-5.4" },
          delegatedTestModelSelection: {
            instanceId: codex,
            model: "gpt-5.4",
            options: [effort("low")],
          },
        },
      },
      Effect.gen(function* () {
        const review = yield* delegated({ role: "review" });
        assert.deepEqual(review.selection, { instanceId: codex, model: "gpt-5.4" });
        const test = yield* delegated({ role: "test" });
        assert.deepEqual(test.selection?.options, [effort("low")]);
      }),
    ),
  );

  it.effect.each([
    {
      name: "its provider is off for the project",
      settings: {
        projectSettingsOverrides: {
          [projectId]: { providerInstances: { [codexWork]: { enabled: false } } },
        },
      },
    },
    {
      name: "its provider is not signed in",
      providers: [
        provider(codex, ["gpt-5.4"]),
        { ...provider(codexWork, ["gpt-5.5"]), auth: { status: "unauthenticated" as const } },
      ],
    },
    { name: "its provider is gone", providers: [provider(codex, ["gpt-5.4"])] },
    {
      name: "its model is gone",
      providers: [provider(codex, ["gpt-5.4"]), provider(codexWork, ["gpt-6"])],
    },
    {
      name: "its model no longer takes a saved option",
      providers: [
        provider(codex, ["gpt-5.4"]),
        {
          ...provider(codexWork, []),
          models: [
            {
              slug: "gpt-5.5",
              name: "GPT-5.5",
              isCustom: false,
              capabilities: { optionDescriptors: [] },
            },
          ],
        },
      ],
    },
  ])("refuses the task when $name instead of choosing another model", (testCase) =>
    withParent(
      {
        settings: { delegatedImplementationModelSelection: strong, ...testCase.settings },
        ...(testCase.providers === undefined ? {} : { providers: testCase.providers }),
      },
      Effect.gen(function* () {
        const error = yield* delegate({ role: "implementation" }).pipe(Effect.flip);
        assert.include(
          error.message,
          "The user's environment default for implementation tasks, gpt-5.5 on codex-work, cannot run:",
        );
        assert.include(error.message, "Settings → Threads → Delegated tasks");
        assert.equal(yield* taskCount, 0);
        // The unusable default blocks its own role only.
        assert.equal((yield* delegated({ role: "review" })).source, "parent");
      }),
    ),
  );

  it.effect("returns the original task on a retry, whatever the default is by then", () =>
    withParent(
      { settings: { delegatedReviewModelSelection: strong } },
      Effect.gen(function* () {
        const settings = yield* ServerSettings.ServerSettingsService;
        const request = {
          role: "review",
          runtimeMode: "auto-accept-edits",
          clientRequestId: "review-once",
        } as const;
        const first = yield* delegate(request);
        assert.equal(first.model, strong.model);
        const changes = [
          { delegatedReviewModelSelection: cheap },
          { delegatedReviewModelSelection: null },
          {
            delegatedReviewModelSelection: strong,
            projectSettingsOverrides: {
              [projectId]: { providerInstances: { [codexWork]: { enabled: false } } },
            },
          },
        ];
        for (const change of changes) {
          yield* settings.updateSettings(change);
          const retry = yield* delegate(request);
          assert.equal(retry.childThreadId, first.childThreadId);
          assert.deepEqual(
            [retry.model, retry.options, retry.modelSource],
            [strong.model, strong.options, "environment"],
          );
        }
        assert.equal(yield* taskCount, 1);
      }),
    ),
  );

  it.effect("sends a linked environment the role but none of this one's defaults", () => {
    const sent: Array<unknown> = [];
    return withParent(
      {
        settings: { delegatedReviewModelSelection: strong },
        remoteDelegation: {
          delegate: (_scope, input) => {
            sent.push(input);
            return Effect.interrupt;
          },
        },
      },
      Effect.gen(function* () {
        const environmentId = EnvironmentId.make("environment:role-defaults-box");
        yield* delegate({ role: "review", target: { environmentId } }).pipe(Effect.exit);
        assert.deepEqual(sent, [
          { task: "Do the work.", mode: "async", role: "review", target: { environmentId } },
        ]);
      }),
    );
  });

  it.effect("lists the configured defaults and which setting each comes from", () =>
    withParent(
      {},
      Effect.gen(function* () {
        const service = yield* OrchestratorMcpService.OrchestratorMcpService;
        const settings = yield* ServerSettings.ServerSettingsService;
        // Nothing configured adds nothing to the agent's context.
        assert.notProperty(yield* service.capabilities(scope), "roleDefaults");
        yield* settings.updateSettings({
          delegatedImplementationModelSelection: strong,
          delegatedReviewModelSelection: strong,
          projectSettingsOverrides: { [projectId]: { delegatedReviewModelSelection: cheap } },
        });
        assert.deepEqual((yield* service.capabilities(scope)).roleDefaults?.roles, [
          {
            role: "implementation",
            providerInstanceId: codexWork,
            model: strong.model,
            options: strong.options,
            source: "environment",
          },
          {
            role: "review",
            providerInstanceId: codex,
            model: cheap.model,
            options: cheap.options,
            source: "project",
          },
        ]);
      }),
    ),
  );
});
