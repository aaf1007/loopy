import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  EventId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  ThreadId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
} from "@t3tools/contracts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { CodexProviderCapabilitiesV2 } from "../orchestration-v2/Adapters/CodexAdapterV2.ts";
import * as EffectOutbox from "../orchestration-v2/EffectOutbox.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../orchestration-v2/testkit/ProviderReplayHarness.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as BotHomeReports from "./BotHomeReports.ts";
import { homeCardCommandId, homeWorkerId, projectReviewKey } from "./HomeHandoff.ts";

const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "gpt-5.1-codex" };
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed for reports"),
} as ProviderAdapter.ProviderAdapterV2["Service"];
const layerDatabase = SqlitePersistence.layerMemory;
const layerTest = BotHomeReports.layer.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      layerDatabase,
      ProjectionStore.layer.pipe(Layer.provide(layerDatabase)),
      EffectOutbox.layer.pipe(Layer.provide(layerDatabase)),
      ProviderReplayHarness.layerWithRegistry(
        { name: "bot-home-reports" },
        ProviderAdapterRegistry.layerFromAdapters([adapter]),
        { databaseLayer: layerDatabase, runEffectWorker: false },
      ),
      Layer.mock(ServerEnvironment.ServerEnvironment)({
        getEnvironmentId: Effect.succeed(EnvironmentId.make("environment")),
      }),
    ),
  ),
);

const homeThreadId = ThreadId.make("thread:home");
const botId = "00000000-0000-4000-8000-000000000001";
const projectId = ProjectId.make("project:app");

/** A bot's Home mid-turn, a project thread it launched, and Home's card for that thread. */
const launchId = CommandId.make("launch:test");
const setup = Effect.fn("test.setup")(function* (origin: "home" | "project" = "home") {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO bot_profiles (id, revision, profile_json) VALUES (${botId}, 1, ${JSON.stringify({ enabled: true })})`;
  const start = Effect.fn("test.start")(function* (input: {
    readonly threadId: ThreadId;
    readonly projectId: ProjectId;
    readonly text: string;
    readonly bot?: boolean;
  }) {
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`create:${input.threadId}`),
      threadId: input.threadId,
      projectId: input.projectId,
      title: input.text,
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
      ...(input.bot
        ? {
            bot: {
              id: botId,
              home: origin === "home",
              revision: 1,
              projectId: origin === "home" ? null : input.projectId,
            },
          }
        : {}),
    });
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`start:${input.threadId}`),
      threadId: input.threadId,
      messageId: MessageId.make(
        input.threadId === homeWorkerId(launchId) ? launchId : `message:${input.threadId}`,
      ),
      text: input.text,
      attachments: [],
      dispatchMode: { type: "start_immediately" },
      createdBy: "user",
      creationSource: "web",
    });
    return (yield* projections.getThreadRecords(input.threadId, ["runs"])).runs[0]!;
  });
  const homeRun = yield* start({
    threadId: homeThreadId,
    projectId: ProjectId.make(origin === "home" ? "project:scratch" : "project:source"),
    text: "Fix the login bug in app",
    bot: true,
  });
  const targetThreadId =
    origin === "home" ? ThreadId.make("thread:launched") : homeWorkerId(launchId);
  const targetRun = yield* start({ threadId: targetThreadId, projectId, text: "Fix login" });
  if (origin === "home")
    yield* orchestrator.dispatch({
      type: "thread.created.record",
      commandId: homeCardCommandId(targetThreadId),
      parentThreadId: homeThreadId,
      parentRunId: homeRun.id,
      parentNodeId: homeRun.rootNodeId!,
      targetThreadId,
      targetRunId: targetRun.id,
    });
  return { targetThreadId, targetRun, homeRun };
});

const ended = (
  run: OrchestrationV2Run,
  status: "completed" | "failed" | "interrupted",
): Effect.Effect<OrchestrationV2DomainEvent> =>
  Effect.map(DateTime.now, (now) => ({
    id: EventId.make(`event:${run.id}:${status}`),
    type: "run.updated",
    threadId: run.threadId,
    runId: run.id,
    occurredAt: now,
    payload: { ...run, status, completedAt: now },
  }));

const reports = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const home = yield* projections.getThreadRecords(homeThreadId, ["messages"]);
  return home.messages.filter((message) => message.id.startsWith("message:bot-home-report:"));
});

const reviewCases = ["home", "project", "other project", "other worker", "other run"] as const;
it.effect.each(reviewCases)("binds a local approval to the reviewed job (%s)", (scenario) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const { homeRun, targetThreadId, targetRun } = yield* setup(
      scenario === "home" ? "home" : "project",
    );
    const now = yield* DateTime.now;
    const sessionId = ProviderSessionId.make("session:home");
    const threadId = homeThreadId;
    yield* projections.apply({
      id: EventId.make("session:home"),
      type: "provider-session.attached",
      threadId,
      occurredAt: now,
      payload: {
        id: sessionId,
        driver: adapter.driver,
        providerInstanceId: instanceId,
        status: "ready",
        cwd: "/repo",
        model: modelSelection.model,
        capabilities: CodexProviderCapabilitiesV2,
        createdAt: now,
        updatedAt: now,
        lastError: null,
      },
    });
    const { providerThreads } = yield* projections.getThreadRecords(threadId, ["providerThreads"]);
    const providerThread = providerThreads.find(
      (thread) => thread.id === homeRun.providerThreadId,
    )!;
    yield* projections.apply({
      id: EventId.make("provider-thread:home"),
      type: "provider-thread.updated",
      threadId,
      occurredAt: now,
      payload: { ...providerThread, providerSessionId: sessionId },
    });
    const prompt = "Start a thread in app? Fix login";
    const result = yield* orchestrator.dispatch({
      type: "bot.home-launch.request",
      commandId: CommandId.make(
        projectReviewKey(
          scenario === "other project" ? ProjectId.make("elsewhere") : projectId,
          scenario === "other worker" ? ThreadId.make("different") : targetThreadId,
        ) + "nonce",
      ),
      threadId,
      runId: homeRun.id,
      nodeId: homeRun.rootNodeId!,
      prompt,
    });
    const request = result.storedEvents
      .map((row) => row.event)
      .find((event) => event.type === "runtime-request.updated")!.payload;
    assert.equal(request.status, "pending");
    const context = yield* projections.getRuntimeResponseContext(threadId, request.id);
    assert.strictEqual(context.item?.type === "approval_request" && context.item.prompt, prompt);
    yield* orchestrator.dispatch({
      type: "runtime-request.respond",
      commandId: CommandId.make("approve:home"),
      threadId,
      requestId: request.id,
      decision: "accept",
    });
    // A fast answer may already be stored when the launch handler starts listening.
    const answer = yield* orchestrator
      .streamStoredEventsFrom({
        threadId,
        afterSequence: result.sequence,
        eventType: "runtime-request.updated",
      })
      .pipe(Stream.runHead);
    assert.deepInclude(answer._tag === "Some" ? answer.value.event.payload : {}, {
      id: request.id,
      status: "resolved",
      decision: "accept",
    });
    const sql = yield* SqlClient.SqlClient;
    const deliveries =
      yield* sql`SELECT * FROM orchestration_v2_effect_outbox WHERE effect_id LIKE '%approve:home%'`;
    assert.isEmpty(deliveries);
    if (scenario === "home") return;
    const record = orchestrator.dispatch({
      type: "thread.created.record",
      commandId: homeCardCommandId(targetThreadId),
      parentThreadId: threadId,
      parentRunId: homeRun.id,
      parentNodeId: homeRun.rootNodeId!,
      targetThreadId,
      targetRunId: scenario === "other run" ? null : targetRun.id,
    });
    if (scenario === "project") {
      yield* record;
      yield* record;
      const { turnItems } = yield* projections.getThreadRecords(threadId, ["turnItems"]);
      assert.lengthOf(
        turnItems.filter(
          (item) => item.type === "thread_created" && item.targetRunId === targetRun.id,
        ),
        1,
      );
      yield* (yield* BotHomeReports.BotHomeReports).handle(yield* ended(targetRun, "completed"));
      assert.lengthOf(yield* reports, 0);
    } else {
      assert.equal((yield* Effect.flip(record))._tag, "OrchestratorDispatchError");
    }
  }).pipe(Effect.provide(layerTest)),
);

it.effect("reports a launched run's result and pull request to Home once", () =>
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const reactor = yield* BotHomeReports.BotHomeReports;
    const { targetThreadId, targetRun } = yield* setup();
    const now = yield* DateTime.now;
    yield* projections.apply({
      id: EventId.make("event:final"),
      type: "message.updated",
      threadId: targetThreadId,
      runId: targetRun.id,
      occurredAt: now,
      payload: {
        id: MessageId.make("message:final"),
        threadId: targetThreadId,
        runId: targetRun.id,
        nodeId: targetRun.rootNodeId,
        role: "assistant",
        createdBy: "agent",
        creationSource: "provider",
        text: `Fixed the login redirect. ${"x".repeat(2_000)}`,
        attachments: [],
        streaming: false,
        createdAt: now,
        updatedAt: now,
      },
    });
    yield* (yield* Orchestrator.OrchestratorV2).dispatch({
      type: "thread.metadata.update",
      commandId: CommandId.make("link-pr"),
      threadId: targetThreadId,
      linkedPullRequest: {
        projectId,
        repository: "example/app",
        number: 7,
        url: "https://github.com/example/app/pull/7",
      },
    });

    const event = yield* ended(targetRun, "completed");
    yield* reactor.handle(event);
    yield* reactor.handle(event);

    const [report, ...rest] = yield* reports;
    assert.lengthOf(rest, 0);
    assert.deepInclude(report!.notification, {
      source: { kind: "system" },
      outcome: "completed",
      homeReport: { threadId: targetThreadId, runId: targetRun.id },
      summary: 'Project thread "Fix login" finished',
    });
    assert.include(
      report!.text,
      "[Fix login](t3-thread://v2/environment/thread:launched), finished.",
    );
    assert.include(report!.text, "Fixed the login redirect.");
    assert.include(report!.text, "https://github.com/example/app/pull/7");
    // The final message is cut short; the details stay in the project thread.
    assert.isBelow(report!.text.length, 1_800);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("reports a failed launch with its error", () =>
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const reactor = yield* BotHomeReports.BotHomeReports;
    const { targetThreadId, targetRun } = yield* setup();
    const now = yield* DateTime.now;
    yield* projections.apply({
      id: EventId.make("event:error"),
      type: "turn-item.updated",
      threadId: targetThreadId,
      runId: targetRun.id,
      occurredAt: now,
      payload: {
        id: "turn-item:error" as never,
        threadId: targetThreadId,
        runId: targetRun.id,
        nodeId: targetRun.rootNodeId,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        status: "failed",
        title: null,
        startedAt: now,
        completedAt: now,
        updatedAt: now,
        type: "error",
        failure: {
          class: "usage_limit",
          message: "Usage limit reached.",
          code: null,
          retryable: false,
        },
      } as never,
    });
    yield* reactor.handle(yield* ended(targetRun, "failed"));
    const [report] = yield* reports;
    assert.include(report!.text, "failed");
    assert.include(report!.text, "Usage limit reached.");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("reports a run that ended before Home recorded its card", () =>
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const reactor = yield* BotHomeReports.BotHomeReports;
    const { targetThreadId, targetRun } = yield* setup();
    const failed = yield* ended(targetRun, "failed");
    yield* projections.apply(failed);
    const home = yield* projections.getThreadRecords(homeThreadId, ["turnItems"], {
      turnItemTypes: ["thread_created"],
    });
    const card = home.turnItems.find(
      (item) => item.type === "thread_created" && item.targetThreadId === targetThreadId,
    )!;
    const recorded: OrchestrationV2DomainEvent = {
      id: EventId.make("event:card"),
      type: "turn-item.updated",
      threadId: homeThreadId,
      runId: card.runId ?? undefined,
      occurredAt: failed.occurredAt,
      payload: card,
    };
    yield* reactor.handle(recorded);
    yield* reactor.handle(failed);
    const [report, ...rest] = yield* reports;
    assert.lengthOf(rest, 0);
    assert.include(report!.text, "failed");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("stays quiet for runs Home did not start, stopped runs and a disabled bot", () =>
  Effect.gen(function* () {
    const reactor = yield* BotHomeReports.BotHomeReports;
    const { targetRun } = yield* setup();
    const sql = yield* SqlClient.SqlClient;
    yield* sql`UPDATE bot_profiles SET profile_json = ${JSON.stringify({ enabled: false })} WHERE id = ${botId}`;
    // Disabled: the bot cannot take the turn a report would queue.
    yield* reactor.handle(yield* ended(targetRun, "completed"));
    assert.lengthOf(yield* reports, 0);
    yield* sql`UPDATE bot_profiles SET profile_json = ${JSON.stringify({ enabled: true })} WHERE id = ${botId}`;
    // A later turn in the project thread is the user's own.
    yield* reactor.handle(
      yield* ended({ ...targetRun, id: "run:later" as OrchestrationV2Run["id"] }, "completed"),
    );
    // A stop leaves the card's status to say so.
    yield* reactor.handle(yield* ended(targetRun, "interrupted"));
    // No card names this thread.
    yield* reactor.handle(
      yield* ended({ ...targetRun, threadId: ThreadId.make("thread:unrelated") }, "completed"),
    );
    assert.lengthOf(yield* reports, 0);
  }).pipe(Effect.provide(layerTest)),
);

it.effect("a plain thread cannot attach another project's result", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const { targetThreadId, targetRun } = yield* setup();
    const parentThreadId = ThreadId.make("thread:other-project");
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make("create:other-project"),
      threadId: parentThreadId,
      projectId: ProjectId.make("project:other"),
      title: "Other",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
    });
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make("start:other-project"),
      threadId: parentThreadId,
      messageId: MessageId.make("message:other-project"),
      text: "Hello",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
      createdBy: "user",
      creationSource: "web",
    });
    const parentRun = (yield* projections.getThreadRecords(parentThreadId, ["runs"])).runs[0]!;
    const refused = yield* orchestrator
      .dispatch({
        type: "thread.created.record",
        commandId: CommandId.make("record:other-project"),
        parentThreadId,
        parentRunId: parentRun.id,
        parentNodeId: parentRun.rootNodeId!,
        targetThreadId,
        targetRunId: targetRun.id,
      })
      .pipe(Effect.flip);
    assert.deepInclude(refused, {
      _tag: "OrchestratorDispatchError",
      cause: `Target thread ${targetThreadId} belongs to another project.`,
    });
  }).pipe(Effect.provide(layerTest)),
);
