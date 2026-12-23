import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  CheckpointId,
  CheckpointRef,
  CommandId,
  EventId,
  type ImplementationReviewer,
  type ImplementationReviewStatus,
  MessageId,
  type ModelSelection,
  type NodeId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Subagent,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerSettingsPatch,
  TextGenerationError,
  type TextGeneratorConfig,
  ThreadId,
} from "@t3tools/contracts";
import {
  claudeReviewDestination,
  textGeneratorReviewDestination,
} from "@t3tools/shared/implementationReview";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import type {
  ImplementationReviewGenerationInput,
  ImplementationReviewGenerationResult,
} from "@t3tools/provider-core/server/textGeneration";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as CheckpointStore from "../checkpointing/CheckpointStore.ts";
import * as ServerConfig from "../config.ts";
import * as McpSessionRegistryTestkit from "../mcp/McpSessionRegistry.testkit.ts";
import { CodexProviderCapabilitiesV2 } from "../orchestration-v2/Adapters/CodexAdapterV2.ts";
import { checkpointRefForScopeOrdinal } from "../orchestration-v2/CheckpointService.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderTurnStartServiceTestkit from "../orchestration-v2/ProviderTurnStartService.testkit.ts";
import * as RuntimeLayer from "../orchestration-v2/runtimeLayer.ts";
import * as ThreadCommandExecutor from "../orchestration-v2/ThreadCommandExecutor.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectEnrichmentService from "../project/ProjectEnrichmentService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ModelManifest from "../provider/ModelManifest.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as ImplementationReviews from "./ImplementationReviews.ts";

const parentThreadId = ThreadId.make("thread:reviewed-parent");
const projectId = ProjectId.make("project:reviewed");
const codex = ProviderInstanceId.make("codex");
const driver = ProviderDriverKind.make("codex");
const implementer = { instanceId: codex, model: "gpt-5.4" } satisfies ModelSelection;
const reviewer = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  model: "claude-review-test",
  destination: claudeReviewDestination({}).id,
} satisfies ImplementationReviewer;

const router = ProviderInstanceId.make("router");
const routerConfig = {
  kind: "openaiCompatible",
  label: "Router",
  baseUrl: "https://router.test/token-one/v1",
  apiKey: "",
  enabled: true,
} satisfies TextGeneratorConfig;
const routed = {
  instanceId: router,
  model: "meta/llama-5",
  destination: textGeneratorReviewDestination(routerConfig).id,
} satisfies ImplementationReviewer;
/** The project's approval, and the text generator `routed` names, or none. */
const routedSettings = (
  approval: ImplementationReviewer | null,
  config: TextGeneratorConfig | null = routerConfig,
): ServerSettingsPatch => ({
  textGenerators: { [router]: config },
  projectSettingsOverrides: { [projectId]: { implementationReviewModelSelection: approval } },
});

const CLEAN = { verdict: "clean", findings: [] } satisfies ImplementationReviewGenerationResult;

const providerInstance = {
  instanceId: codex,
  driverKind: driver,
  continuationIdentity: { driverKind: driver, continuationKey: "codex:test" },
  displayName: "Codex test",
  enabled: true,
  snapshot: { getSnapshot: Effect.succeed({}) } as unknown as ProviderInstance["snapshot"],
  orchestrationAdapter: {
    instanceId: codex,
    driver,
    getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
    planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" }),
    openSession: () => Effect.die("No implementer starts in these tests."),
  } as ProviderAdapter.ProviderAdapterV2["Service"],
  textGeneration: {} as ProviderInstance["textGeneration"],
} satisfies ProviderInstance;

const layerPlatform = Layer.mergeAll(
  NodeServices.layer,
  NodeCrypto.layer,
  Layer.mock(SourceControlProviderRegistry.SourceControlProviderRegistry)({
    resolveLink: () => Effect.die("unused title link"),
  }),
);
const layerConfig = ServerConfig.layerTest(process.cwd(), { prefix: "t3-implementation-reviews-" });
const layerGit = CheckpointStore.layer.pipe(
  Layer.provideMerge(VcsDriverRegistry.layer),
  Layer.provideMerge(GitVcsDriver.layer),
  Layer.provideMerge(VcsProcess.layer),
  Layer.provide(layerConfig),
  Layer.provide(layerPlatform),
);
const enrichment = {
  repositoryIdentity: null,
  faviconPath: null,
  repositoryIdentityResolved: false,
};

const makeBaseLayer = () =>
  Layer.mergeAll(
    RuntimeLayer.layer,
    RuntimeLayer.layerEventSink,
    ThreadCommandExecutor.layer,
    ProjectionStore.layer,
  ).pipe(
    Layer.provideMerge(RuntimeLayer.layerProjectService),
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(WorkspacePaths.WorkspacePaths)({
          normalizeWorkspaceRoot: (workspaceRoot) => Effect.succeed(workspaceRoot),
        }),
        Layer.mock(ProjectEnrichmentService.ProjectEnrichmentService)({
          peek: () => Effect.succeed(enrichment),
          getAvailable: () => Effect.succeed(enrichment),
          request: () => Effect.void,
          invalidate: () => Effect.void,
        }),
        ProviderTurnStartServiceTestkit.layer,
        McpSessionRegistryTestkit.layer,
        McpProviderSessions.layer,
        ModelManifest.layerTest,
        Layer.succeed(ProviderInstanceRegistry.ProviderInstanceRegistry, {
          getInstance: (id) => Effect.succeed(id === codex ? providerInstance : undefined),
          listInstances: Effect.succeed([providerInstance]),
          listUnavailable: Effect.succeed([]),
          streamChanges: Stream.empty,
          subscribeChanges: Effect.never,
        }),
      ),
    ),
    Layer.provide(SqlitePersistence.layerMemory),
    Layer.provideMerge(layerGit),
    Layer.provideMerge(
      ServerSettings.layerTest({
        projectSettingsOverrides: {
          [projectId]: { implementationReviewModelSelection: reviewer },
        },
      }),
    ),
    Layer.provide(layerConfig),
    Layer.provideMerge(layerPlatform),
  );

const reviewOf = (task: OrchestrationV2Subagent) => task.review;

/** A delegated task at work in its own checkout, with a scripted reviewer that logs its calls. */
const makeTask = Effect.fn("test.makeTask")(function* (
  options: {
    readonly approved?: ImplementationReviewer | null;
    readonly sharedCheckout?: boolean;
    readonly unchanged?: boolean;
    readonly reply?: Effect.Effect<ImplementationReviewGenerationResult, TextGenerationError>;
    /** Saved as soon as a review has read the settings once, between its first check and its send. */
    readonly changedAfterCheck?: ServerSettingsPatch;
  } = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const vcs = yield* VcsProcess.VcsProcess;
  const checkpoints = yield* CheckpointStore.CheckpointStore;
  const engine = yield* Orchestrator.OrchestratorV2;
  const sink = yield* EventSink.EventSinkV2;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-reviewed-" });
  const git = (...args: ReadonlyArray<string>) =>
    vcs
      .run({ operation: "test.git", command: "git", cwd: root, args, timeoutMs: 20_000 })
      .pipe(Effect.map((result) => result.stdout));
  const write = (file: string, text: string) => fs.writeFileString(path.join(root, file), text);
  yield* git("init", "-b", "main");
  yield* git("config", "user.email", "test@example.com");
  yield* git("config", "user.name", "Test");
  yield* git("config", "commit.gpgsign", "false");
  yield* write("a.ts", "one\ntwo\nthree\n");
  yield* git("add", "-A");
  yield* git("commit", "-m", "base");

  yield* (yield* ProjectService.ProjectService).create({
    commandId: CommandId.make("project:create"),
    projectId,
    title: "Reviewed",
    workspaceRoot: root,
  });
  yield* engine.dispatch({
    type: "thread.create",
    createdBy: "user",
    creationSource: "web",
    commandId: CommandId.make("parent:create"),
    threadId: parentThreadId,
    projectId,
    title: "Parent",
    modelSelection: implementer,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
  });
  yield* engine.dispatch({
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
  const parentRun = (yield* engine.getThreadProjection(parentThreadId)).runs[0]!;
  yield* engine.dispatch({
    type: "delegated_task.request",
    createdBy: "agent",
    creationSource: "mcp",
    commandId: CommandId.make("task:request"),
    parentThreadId,
    parentRunId: parentRun.id,
    parentNodeId: parentRun.rootNodeId!,
    task: "Change the second line.",
    role: "implementation",
    modelSelection: implementer,
    ...(options.approved === null ? {} : { automaticReviewer: options.approved ?? reviewer }),
    runtimeMode: "full-access",
    interactionMode: "default",
  });
  const task = Effect.map(
    engine.getThreadProjection(parentThreadId),
    ({ subagents }) => subagents[0]!,
  );
  const { id: taskId, childThreadId } = yield* task;
  if (options.sharedCheckout !== true) {
    yield* engine.dispatch({
      type: "thread.metadata.update",
      commandId: CommandId.make("child:worktree"),
      threadId: childThreadId!,
      worktreePath: root,
    });
  }
  const childRun = (yield* engine.getThreadProjection(childThreadId!)).runs[0]!;
  const [scope] = (yield* engine.getThreadProjection(childThreadId!)).checkpointScopes;
  assert.equal(scope!.cwd, root);
  yield* checkpoints.captureCheckpoint({
    cwd: root,
    checkpointRef: yield* checkpointRefForScopeOrdinal({
      scopeId: scope!.id,
      ordinalWithinScope: 0,
    }),
  });

  const calls: Array<ImplementationReviewGenerationInput> = [];
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  let change = options.changedAfterCheck;
  const getSettings = serverSettings.getSettings.pipe(
    Effect.tap(() => {
      const patch = change;
      change = undefined;
      return patch === undefined ? Effect.void : serverSettings.updateSettings(patch);
    }),
  );
  const layerReviews = ImplementationReviews.layer.pipe(
    Layer.provide(
      Layer.succeed(ServerSettings.ServerSettingsService, { ...serverSettings, getSettings }),
    ),
    Layer.provide(
      Layer.mock(TextGeneration.TextGeneration)({
        generateImplementationReview: (input) =>
          Effect.suspend(() => {
            calls.push(input);
            return options.reply ?? Effect.succeed(CLEAN);
          }),
      }),
    ),
  );
  let settled = 0;
  /** Ends the child's run, as its provider would; the orchestrator then ends the task. */
  const settle = Effect.fn("test.settle")(function* (status: "completed" | "failed") {
    const at = yield* DateTime.now;
    const event: OrchestrationV2DomainEvent = {
      id: EventId.make(`event:child-settled:${(settled += 1)}`),
      type: "run.updated",
      threadId: childThreadId!,
      runId: childRun.id,
      providerInstanceId: codex,
      occurredAt: at,
      payload: { ...childRun, status, startedAt: at, completedAt: at },
    };
    yield* sink.write({ events: [event] });
  });
  /** A later turn in the child ended and its checkpoint was captured. */
  const captured = Effect.fn("test.captured")(function* () {
    const at = yield* DateTime.now;
    yield* sink.write({
      events: [
        {
          id: EventId.make("event:child-captured"),
          type: "checkpoint.captured",
          threadId: childThreadId!,
          occurredAt: at,
          payload: {
            id: CheckpointId.make("checkpoint:child"),
            threadId: childThreadId!,
            scopeId: scope!.id,
            runId: null,
            nodeId: scope!.nodeId,
            parentCheckpointId: null,
            ordinalWithinScope: 1,
            appRunOrdinal: null,
            ref: CheckpointRef.make("refs/t3/test-child"),
            status: "ready",
            files: [],
            capturedAt: at,
          },
        },
      ],
    });
  });
  /** The first recorded state of the task that matches, past or still to come. */
  const awaitTask = (matches: (task: OrchestrationV2Subagent) => boolean) =>
    sink.stream({ afterSequence: 0, eventType: "subagent.updated" }).pipe(
      Stream.map(({ event }) => event),
      Stream.filter(
        (event) =>
          event.type === "subagent.updated" &&
          event.payload.id === taskId &&
          matches(event.payload),
      ),
      Stream.runHead,
      Effect.flatMap(Effect.fromOption),
      Effect.map((event) => event as Extract<typeof event, { type: "subagent.updated" }>),
    );
  const awaitReview = (...statuses: ReadonlyArray<ImplementationReviewStatus>) =>
    awaitTask((row) => row.review !== undefined && statuses.includes(row.review.status)).pipe(
      Effect.map(({ payload }) => payload.review!),
    );
  const target = { threadId: parentThreadId, taskId: taskId as NodeId };
  return {
    git,
    write,
    calls,
    task,
    target,
    settle,
    captured,
    awaitTask,
    awaitReview,
    childThreadId: childThreadId!,
    review: Effect.map(task, reviewOf),
    /** Everything but Git's own temporary refs, which must be gone too. */
    checkout: Effect.all({
      status: git("status", "--porcelain=v2", "--branch"),
      index: git("ls-files", "--stage"),
      refs: git("for-each-ref"),
    }),
    /** One server lifetime of the feature. */
    serve: <A, E, R>(
      use: (
        reviews: ImplementationReviews.ImplementationReviews["Service"],
      ) => Effect.Effect<A, E, R>,
    ) =>
      Effect.gen(function* () {
        const reviews = yield* ImplementationReviews.ImplementationReviews;
        yield* reviews.run();
        return yield* use(reviews);
      }).pipe(Effect.scoped, Effect.provide(layerReviews, { local: true })),
  };
});

type ServerTest<A, E> = Effect.Effect<
  A,
  E,
  Layer.Success<ReturnType<typeof makeBaseLayer>> | Scope.Scope
>;
const inServer = <A, E>(test: ServerTest<A, E>) =>
  test.pipe(Effect.scoped, Effect.provide(makeBaseLayer(), { local: true }));
const live = <A, E>(name: string, test: () => ServerTest<A, E>) =>
  it.live(name, () => inServer(Effect.suspend(test)));

describe("implementation reviews", () => {
  live("send a finished task's uncommitted change once, and leave the checkout alone", () =>
    Effect.gen(function* () {
      const release = yield* Deferred.make<void>();
      const work = yield* makeTask({ reply: Deferred.await(release).pipe(Effect.as(CLEAN)) });
      yield* work.write("a.ts", "one\nTWO\nthree\n");
      yield* work.write("new.ts", "new\n");
      const before = yield* work.checkout;
      yield* work.serve((reviews) =>
        Effect.gen(function* () {
          assert.equal((yield* work.review)?.status, "waiting");
          yield* work.settle("completed");
          const running = yield* work.awaitReview("running");
          const finished = yield* work.awaitTask((row) => row.status === "completed");
          yield* Effect.forEach([1, 2, 3], () => reviews.handle(finished), {
            concurrency: "unbounded",
          });
          yield* Deferred.succeed(release, undefined);
          const review = yield* work.awaitReview("clean");
          yield* reviews.handle(finished);

          assert.lengthOf(work.calls, 1);
          const [call] = work.calls;
          assert.equal(call!.task, "Change the second line.");
          assert.deepEqual(call!.modelSelection, reviewer);
          assert.include(call!.patch, "+TWO");
          assert.include(call!.patch, "new.ts");
          assert.deepEqual(review.snapshot, running.snapshot);
          assert.deepInclude(review.snapshot, { files: 2, additions: 2, deletions: 1 });
          assert.isUndefined(review.stale);
          assert.deepEqual(yield* work.checkout, before);
        }),
      );
    }),
  );

  live("order findings by priority and point only at what was sent", () =>
    Effect.gen(function* () {
      const work = yield* makeTask({
        reply: Effect.succeed({
          verdict: "findings",
          findings: [
            { priority: "low", path: "a.ts", line: 900, title: "Naming", detail: "" },
            { priority: "critical", path: "b/a.ts", line: 2, title: "Loses data", detail: "Why." },
          ],
        }),
      });
      yield* work.write("a.ts", "one\nTWO\nthree\n");
      yield* work.serve(() =>
        Effect.gen(function* () {
          yield* work.settle("completed");
          assert.deepEqual((yield* work.awaitReview("findings")).findings, [
            { priority: "critical", path: "a.ts", line: 2, title: "Loses data", detail: "Why." },
            { priority: "low", path: "a.ts", line: null, title: "Naming", detail: "" },
          ]);
        }),
      );
    }),
  );

  it.live.each([
    [
      "a reply that names a file outside the change",
      Effect.succeed({
        verdict: "findings" as const,
        findings: [
          { priority: "high" as const, path: "other.ts", line: 1, title: "Elsewhere", detail: "" },
        ],
      }),
      { status: "failed", reason: "invalid_reply" },
    ],
    [
      "a reply that finds nothing but does not say clean",
      Effect.succeed({ verdict: "findings" as const, findings: [] }),
      { status: "failed", reason: "invalid_reply" },
    ],
    [
      "a provider error",
      Effect.fail(new TextGenerationError({ operation: "review", detail: "Usage limit reached." })),
      { status: "failed", reason: "reviewer_failed", detail: "Usage limit reached." },
    ],
  ] as const)("never show %s as clean", ([, reply, expected]) =>
    inServer(
      Effect.gen(function* () {
        const work = yield* makeTask({ reply });
        yield* work.write("a.ts", "one\nTWO\nthree\n");
        yield* work.serve(() =>
          Effect.gen(function* () {
            yield* work.settle("completed");
            const review = yield* work.awaitReview("clean", "findings", "failed");
            assert.deepInclude(review, expected);
            assert.isDefined(review.snapshot);
          }),
        );
      }),
    ),
  );

  live("share nothing for a task requested before the project approved a reviewer", () =>
    Effect.gen(function* () {
      const work = yield* makeTask({ approved: null });
      yield* work.write("a.ts", "one\nTWO\nthree\n");
      yield* work.serve((reviews) =>
        Effect.gen(function* () {
          yield* work.settle("completed");
          yield* reviews.handle(yield* work.awaitTask((row) => row.status === "completed"));
          assert.isUndefined(yield* work.review);
          assert.lengthOf(work.calls, 0);
        }),
      );
    }),
  );

  it.live.each([
    ["the setting was turned off", {}, null, "completed", ["skipped", "setting_changed"]],
    [
      "another model was approved since",
      {},
      { ...reviewer, model: "claude-other" },
      "completed",
      ["skipped", "setting_changed"],
    ],
    ["the task failed", {}, reviewer, "failed", ["skipped", "task_not_completed"]],
    [
      "the parent works in the same folder",
      { sharedCheckout: true },
      reviewer,
      "completed",
      ["unavailable", "shared_checkout"],
    ],
    [
      "the reviewer cannot prove it has no tools",
      { approved: { instanceId: ProviderInstanceId.make("codex-review"), model: "gpt-5.5" } },
      { instanceId: ProviderInstanceId.make("codex-review"), model: "gpt-5.5" },
      "completed",
      ["unsupported", "reviewer_unsupported"],
    ],
    [
      "the change is gone",
      { unchanged: true },
      reviewer,
      "completed",
      ["unavailable", "no_changes"],
    ],
  ] as const)("share nothing when %s, and say so", ([, options, settings, status, expected]) =>
    inServer(
      Effect.gen(function* () {
        const work = yield* makeTask(options);
        if (!("unchanged" in options)) yield* work.write("a.ts", "one\nTWO\nthree\n");
        const serverSettings = yield* ServerSettings.ServerSettingsService;
        yield* serverSettings.updateSettings({
          projectSettingsOverrides: {
            [projectId]: { implementationReviewModelSelection: settings },
          },
        });
        yield* work.serve(() =>
          Effect.gen(function* () {
            yield* work.settle(status);
            const review = yield* work.awaitReview(
              "clean",
              "failed",
              "skipped",
              "unavailable",
              "unsupported",
            );
            assert.deepEqual<ReadonlyArray<unknown>>([review.status, review.reason], expected);
            assert.lengthOf(work.calls, 0);
          }),
        );
      }),
    ),
  );

  it.live.each([
    [
      "its address changed to another path on the same host",
      { ...routerConfig, baseUrl: "https://router.test/token-two/v1" },
      ["skipped", "reviewer_changed"],
    ],
    [
      "its address changed to another host",
      { ...routerConfig, baseUrl: "https://elsewhere.test/token-one/v1" },
      ["skipped", "reviewer_changed"],
    ],
    [
      "it speaks another API",
      { ...routerConfig, kind: "anthropic" as const },
      ["skipped", "reviewer_changed"],
    ],
    ["it was turned off", { ...routerConfig, enabled: false }, ["unavailable", "reviewer_off"]],
    ["it was removed", null, ["unsupported", "reviewer_unsupported"]],
  ] as const)(
    "share nothing with an approved reviewer when %s, before or during the review",
    ([, config, expected]) =>
      Effect.forEach(
        ["while the task worked", "after the first check"] as const,
        (when) =>
          inServer(
            Effect.gen(function* () {
              const serverSettings = yield* ServerSettings.ServerSettingsService;
              yield* serverSettings.updateSettings(routedSettings(routed));
              const changed = routedSettings(routed, config);
              const work = yield* makeTask({
                approved: routed,
                ...(when === "after the first check" ? { changedAfterCheck: changed } : {}),
              });
              yield* work.write("a.ts", "one\nTWO\nthree\n");
              if (when === "while the task worked") yield* serverSettings.updateSettings(changed);
              yield* work.serve(() =>
                Effect.gen(function* () {
                  yield* work.settle("completed");
                  const review = yield* work.awaitReview(
                    "clean",
                    "failed",
                    "skipped",
                    "unavailable",
                    "unsupported",
                  );
                  assert.deepEqual([review.status, review.reason], [...expected], when);
                  assert.isUndefined(review.snapshot, when);
                  assert.lengthOf(work.calls, 0, when);
                  // An address can hold a credential, so no part of it reaches a client.
                  assert.notInclude(JSON.stringify(review), "router.test");
                  assert.notInclude(JSON.stringify(review), "token-");
                }),
              );
            }),
          ),
        { discard: true },
      ),
  );

  live("share nothing on an approval from before addresses were approved", () =>
    Effect.gen(function* () {
      const { destination: _, ...old } = routed;
      const serverSettings = yield* ServerSettings.ServerSettingsService;
      yield* serverSettings.updateSettings(routedSettings(old));
      const work = yield* makeTask({ approved: old });
      yield* work.write("a.ts", "one\nTWO\nthree\n");
      yield* work.serve(() =>
        Effect.gen(function* () {
          yield* work.settle("completed");
          const review = yield* work.awaitReview("clean", "failed", "skipped");
          assert.deepInclude(review, { status: "skipped", reason: "reviewer_changed" });
          assert.lengthOf(work.calls, 0);
        }),
      );
    }),
  );

  live("send a review on request only to the address the user saw, until they accept another", () =>
    Effect.gen(function* () {
      const serverSettings = yield* ServerSettings.ServerSettingsService;
      const moved = { ...routerConfig, baseUrl: "https://router.test/token-two/v1" };
      yield* serverSettings.updateSettings(routedSettings(null));
      const work = yield* makeTask({ approved: null });
      yield* work.write("a.ts", "one\nTWO\nthree\n");
      yield* work.serve((reviews) =>
        Effect.gen(function* () {
          yield* work.settle("completed");
          yield* work.awaitTask((row) => row.status === "completed");
          const snapshotId = (yield* reviews.preview(work.target)).snapshot!.id;
          yield* serverSettings.updateSettings(routedSettings(null, moved));
          const { destination: _, ...unseen } = routed;
          for (const stale of [routed, unseen]) {
            const refused = yield* reviews
              .start({ ...work.target, reviewer: stale, snapshotId })
              .pipe(Effect.flip, Effect.option);
            assert.equal(Option.getOrUndefined(refused)?.reason, "reviewer_changed");
          }
          assert.isUndefined(yield* work.review);
          assert.lengthOf(work.calls, 0);

          const accepted = {
            ...routed,
            destination: textGeneratorReviewDestination(moved).id,
          };
          yield* reviews.start({ ...work.target, reviewer: accepted, snapshotId });
          assert.deepEqual((yield* work.awaitReview("clean")).reviewer, accepted);
          assert.lengthOf(work.calls, 1);
          // Accepting it once approves nothing for the project.
          const { projectSettingsOverrides } = yield* serverSettings.getSettings;
          assert.isNull(projectSettingsOverrides[projectId]?.implementationReviewModelSelection);
        }),
      );
    }),
  );

  live("share nothing on request when the address changes while the review waits to be sent", () =>
    Effect.gen(function* () {
      const moved = { ...routerConfig, baseUrl: "https://router.test/token-two/v1" };
      const serverSettings = yield* ServerSettings.ServerSettingsService;
      yield* serverSettings.updateSettings(routedSettings(null));
      const work = yield* makeTask({
        approved: null,
        changedAfterCheck: routedSettings(null, moved),
      });
      yield* work.write("a.ts", "one\nTWO\nthree\n");
      yield* work.serve((reviews) =>
        Effect.gen(function* () {
          yield* work.settle("completed");
          yield* work.awaitTask((row) => row.status === "completed");
          const { snapshot } = yield* reviews.preview(work.target);
          yield* reviews.start({ ...work.target, reviewer: routed, snapshotId: snapshot!.id });
          const review = yield* work.awaitReview("clean", "failed", "skipped");
          assert.deepInclude(review, { status: "skipped", reason: "reviewer_changed" });
          assert.lengthOf(work.calls, 0);
        }),
      );
    }),
  );

  live("stop one review and drop what it answers later, then run another on request", () =>
    Effect.gen(function* () {
      const asked = yield* Deferred.make<void>();
      let first = true;
      const work = yield* makeTask({
        reply: Effect.suspend(() => {
          if (!first) return Effect.succeed(CLEAN);
          first = false;
          // Answers although it was interrupted, as a provider that was already done would.
          return Deferred.succeed(asked, undefined).pipe(
            Effect.andThen(Effect.never),
            Effect.onInterrupt(() => Effect.void),
          );
        }),
      });
      yield* work.write("a.ts", "one\nTWO\nthree\n");
      yield* work.serve((reviews) =>
        Effect.gen(function* () {
          yield* work.settle("completed");
          yield* Deferred.await(asked);
          yield* reviews.stop(work.target);
          assert.equal((yield* work.review)?.status, "canceled");
          yield* reviews.stop(work.target);
          assert.equal((yield* work.review)?.status, "canceled");

          const shown = yield* reviews.preview(work.target);
          assert.isNull(shown.blocker);
          assert.deepEqual(shown.files, [{ path: "a.ts", additions: 1, deletions: 1 }]);
          yield* work.write("a.ts", "one\nTWO!\nthree\n");
          const changed = yield* Effect.flip(
            reviews.start({ ...work.target, reviewer, snapshotId: shown.snapshot!.id }),
          );
          assert.equal(changed.reason, "snapshot_changed");
          assert.lengthOf(work.calls, 1);

          const again = yield* reviews.preview(work.target);
          yield* reviews.start({ ...work.target, reviewer, snapshotId: again.snapshot!.id });
          const review = yield* work.awaitReview("clean");
          assert.equal(review.trigger, "manual");
          assert.equal(review.snapshot?.id, again.snapshot!.id);
          assert.lengthOf(work.calls, 2);
        }),
      );
    }),
  );

  live("skip a review that still waits for its task", () =>
    Effect.gen(function* () {
      const work = yield* makeTask();
      yield* work.write("a.ts", "one\nTWO\nthree\n");
      yield* work.serve((reviews) =>
        Effect.gen(function* () {
          yield* reviews.stop(work.target);
          yield* work.settle("completed");
          yield* reviews.handle(yield* work.awaitTask((row) => row.status === "completed"));
          assert.deepInclude(yield* work.review, { status: "skipped", reason: "skipped_by_user" });
          assert.lengthOf(work.calls, 0);
        }),
      );
    }),
  );

  live("refuse a manual review that the rules do not allow", () =>
    Effect.gen(function* () {
      const work = yield* makeTask({ approved: null });
      yield* work.write("a.ts", "one\nTWO\nthree\n");
      yield* work.serve((reviews) =>
        Effect.gen(function* () {
          const refusal = (selection: ModelSelection) =>
            Effect.flip(
              reviews.start({ ...work.target, reviewer: selection, snapshotId: "unseen" }),
            ).pipe(Effect.map(({ reason }) => reason));
          assert.equal(yield* refusal(reviewer), "task_active");
          assert.equal((yield* reviews.preview(work.target)).blocker, "task_active");
          yield* work.settle("completed");
          yield* work.awaitTask((row) => row.status === "completed");
          assert.equal(yield* refusal(implementer), "reviewer_unsupported");
          assert.equal(yield* refusal(reviewer), "snapshot_changed");
          assert.isUndefined(yield* work.review);
          assert.lengthOf(work.calls, 0);
        }),
      );
    }),
  );

  live("mark a result stale when the change moves on, and current again when it returns", () =>
    Effect.gen(function* () {
      const work = yield* makeTask();
      yield* work.write("a.ts", "one\nTWO\nthree\n");
      yield* work.serve((reviews) =>
        Effect.gen(function* () {
          yield* work.settle("completed");
          const review = yield* work.awaitReview("clean");
          yield* work.write("a.ts", "one\nTWO\nthree\nfour\n");
          yield* reviews.preview(work.target);
          assert.deepEqual(yield* work.review, { ...review, stale: true });
          yield* work.write("a.ts", "one\nTWO\nthree\n");
          yield* reviews.preview(work.target);
          assert.equal((yield* work.review)?.stale, false);
          assert.lengthOf(work.calls, 1);
        }),
      );
    }),
  );

  live("mark a result stale by itself when the child's next turn changes the files", () =>
    Effect.gen(function* () {
      const work = yield* makeTask();
      yield* work.write("a.ts", "one\nTWO\nthree\n");
      yield* work.serve(() =>
        Effect.gen(function* () {
          yield* work.settle("completed");
          const review = yield* work.awaitReview("clean");
          yield* work.write("a.ts", "one\nTWO\nthree\nfour\n");
          yield* work.captured();
          const { payload } = yield* work.awaitTask((row) => row.review?.stale === true);
          assert.deepEqual(payload.review, { ...review, stale: true });
          assert.lengthOf(work.calls, 1);
        }),
      );
    }),
  );

  live("fail a review a restart cut off, without sending it again", () =>
    Effect.gen(function* () {
      const asked = yield* Deferred.make<void>();
      const work = yield* makeTask({
        reply: Deferred.succeed(asked, undefined).pipe(Effect.andThen(Effect.never)),
      });
      yield* work.write("a.ts", "one\nTWO\nthree\n");
      yield* work.serve(() => work.settle("completed").pipe(Effect.andThen(Deferred.await(asked))));
      assert.equal((yield* work.review)?.status, "running");
      yield* work.serve((reviews) =>
        Effect.gen(function* () {
          yield* reviews.handle(yield* work.awaitTask((row) => row.status === "completed"));
          assert.deepInclude(yield* work.awaitReview("failed"), {
            status: "failed",
            reason: "server_restarted",
          });
          assert.lengthOf(work.calls, 1);
        }),
      );
    }),
  );
});
