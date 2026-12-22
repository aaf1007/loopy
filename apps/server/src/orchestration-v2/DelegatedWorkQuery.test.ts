import { assert, it } from "@effect/vitest";
import {
  DELEGATED_WORK_MAX_TASKS,
  EventId,
  MessageId,
  NodeId,
  type OrchestrationV2Subagent,
  type OrchestrationV2AppThread,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  RunId,
  ThreadId,
  type ThreadPullRequestLink,
  type TurnTokenUsage,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Tracer from "effect/Tracer";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as DelegatedWorkQuery from "./DelegatedWorkQuery.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

const layerTest = Layer.merge(ProjectionStore.layer, DelegatedWorkQuery.layer).pipe(
  Layer.provideMerge(SqlitePersistence.layerMemory),
);

const driver = ProviderDriverKind.make("codex");
const providerInstanceId = ProviderInstanceId.make("codex");
const projectId = ProjectId.make("project:delegated-work");
const parentThreadId = ThreadId.make("thread:parent");
const at = (minute: number) => DateTime.makeUnsafe(Date.UTC(2026, 0, 10, 0, minute));
const iso = (minute: number) => DateTime.formatIso(at(minute));
const day = { since: iso(0), until: iso(24 * 60) };

const usage = (inputTokens: number, outputTokens: number): TurnTokenUsage => ({
  usageScope: "main_agent",
  hasSubagents: false,
  usageStatus: "complete",
  inputTokens,
  outputTokens,
});

const pullRequest = (
  number: number,
  overrides: Partial<ThreadPullRequestLink> & {
    readonly checksState?: "failing" | "passing" | null;
  } = {},
): ThreadPullRequestLink => {
  const { checksState, ...link } = overrides;
  return {
    host: "github.com",
    repository: "acme/widgets",
    number,
    url: `https://github.com/acme/widgets/pull/${number}`,
    source: "agent",
    linkedAt: iso(1),
    snapshot: {
      state: "open",
      title: "Synthetic pull request",
      headBranch: "feature",
      baseBranch: "main",
      isDraft: false,
      updatedAt: null,
      syncedAt: iso(30),
      ...(checksState === undefined ? {} : { checksState }),
    },
    stack: null,
    ...link,
  };
};

let events = 0;
const eventId = () => EventId.make(`event:delegated-work:${++events}`);

const seedThread = Effect.fn("seedThread")(function* (
  threadId: ThreadId,
  overrides: Partial<OrchestrationV2AppThread> = {},
) {
  const store = yield* ProjectionStore.ProjectionStoreV2;
  yield* store.apply({
    id: eventId(),
    type: "thread.created",
    threadId,
    occurredAt: at(0),
    payload: {
      createdBy: "user",
      creationSource: "web",
      id: threadId,
      projectId,
      title: "Synthetic thread",
      providerInstanceId,
      modelSelection: { instanceId: providerInstanceId, model: "parent-model" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      activeProviderThreadId: null,
      lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
      forkedFrom: null,
      createdAt: at(0),
      updatedAt: at(0),
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
      deletedAt: null,
      ...overrides,
    },
  });
});

const seedTask = Effect.fn("seedTask")(function* (
  name: string,
  overrides: Partial<OrchestrationV2Subagent> = {},
) {
  const store = yield* ProjectionStore.ProjectionStoreV2;
  const taskId = NodeId.make(`node:${name}`);
  const threadId = overrides.threadId ?? parentThreadId;
  yield* store.apply({
    id: eventId(),
    type: "subagent.updated",
    threadId,
    nodeId: taskId,
    driver,
    providerInstanceId,
    occurredAt: at(20),
    payload: {
      id: taskId,
      threadId,
      runId: null,
      parentNodeId: NodeId.make("node:parent-root"),
      origin: "app_owned",
      createdBy: "agent",
      driver,
      providerInstanceId,
      providerThreadId: null,
      childThreadId: null,
      nativeTaskRef: null,
      prompt: "SECRET PROMPT",
      title: "SECRET TITLE",
      model: "requested-model",
      status: "completed",
      result: "SECRET RESULT",
      startedAt: at(10),
      completedAt: at(20),
      updatedAt: at(20),
      ...overrides,
    },
  });
  return taskId;
});

/** The run, attempt and provider turn that did a task's work in its own thread. */
const seedTurn = Effect.fn("seedTurn")(function* (input: {
  readonly threadId: ThreadId;
  readonly ordinal: number;
  readonly taskId?: NodeId;
  readonly requestedAt?: DateTime.Utc;
  readonly model?: string;
  readonly usage?: TurnTokenUsage;
}) {
  const store = yield* ProjectionStore.ProjectionStoreV2;
  const key = `${input.threadId}:${input.ordinal}`;
  const runId = RunId.make(`run:${key}`);
  const attemptId = RunAttemptId.make(`attempt:${key}`);
  const providerThreadId = ProviderThreadId.make(`provider-thread:${input.threadId}`);
  const providerTurnId = ProviderTurnId.make(`turn:${key}`);
  const rootNodeId = NodeId.make(`node:root:${key}`);
  const base = { threadId: input.threadId, runId, nodeId: rootNodeId, occurredAt: at(20) };
  yield* store.apply({
    ...base,
    id: eventId(),
    type: "run.updated",
    providerInstanceId,
    payload: {
      id: runId,
      threadId: input.threadId,
      ordinal: input.ordinal,
      providerInstanceId,
      modelSelection: { instanceId: providerInstanceId, model: "requested-model" },
      providerThreadId,
      userMessageId: MessageId.make(`message:${key}`),
      rootNodeId,
      activeAttemptId: attemptId,
      status: "completed",
      requestedAt: input.requestedAt ?? at(10),
      startedAt: at(10),
      completedAt: at(20),
      checkpointId: null,
      contextHandoffId: null,
      ...(input.taskId === undefined ? {} : { delegatedTaskId: input.taskId }),
    },
  });
  yield* store.apply({
    ...base,
    id: eventId(),
    type: "run-attempt.updated",
    providerInstanceId,
    payload: {
      id: attemptId,
      runId,
      attemptOrdinal: 1,
      rootNodeId,
      providerInstanceId,
      providerThreadId,
      providerTurnId,
      reason: "initial",
      status: "completed",
      startedAt: at(10),
      completedAt: at(20),
    },
  });
  yield* store.apply({
    ...base,
    id: eventId(),
    type: "provider-turn.updated",
    driver,
    providerInstanceId,
    payload: {
      id: providerTurnId,
      providerThreadId,
      nodeId: rootNodeId,
      runAttemptId: attemptId,
      nativeTurnRef: null,
      ordinal: input.ordinal,
      status: "completed",
      startedAt: at(10),
      completedAt: at(20),
      ...(input.model === undefined ? {} : { model: input.model }),
      ...(input.usage === undefined ? {} : { turnTokenUsage: input.usage }),
    },
  });
});

const childOf = (taskId: string): Partial<OrchestrationV2AppThread> => ({
  createdBy: "agent",
  forkedFrom: { type: "node", nodeId: NodeId.make(taskId) },
});

const read = (input = day) =>
  Effect.gen(function* () {
    const query = yield* DelegatedWorkQuery.DelegatedWorkQuery;
    const work = yield* query.read(input);
    return { ...work, byId: new Map(work.tasks.map((task) => [String(task.taskId), task])) };
  });

it.effect("reports each delegated request once, with only the evidence recorded for it", () =>
  Effect.gen(function* () {
    yield* seedThread(parentThreadId);
    yield* seedTurn({
      threadId: parentThreadId,
      ordinal: 1,
      model: "parent-model",
      usage: usage(9_000, 9_000),
    });

    const fastThread = ThreadId.make("thread:fast");
    yield* seedThread(fastThread, {
      ...childOf("node:fast"),
      pullRequests: [
        pullRequest(1, { checksState: "failing" }),
        pullRequest(2, { checksState: "passing", source: "stack" }),
        pullRequest(3, { snapshot: null }),
      ],
    });
    yield* seedTask("fast", { childThreadId: fastThread, role: "review" });
    yield* seedTurn({
      threadId: fastThread,
      ordinal: 1,
      model: "actual-fast",
      usage: usage(100, 10),
    });
    const followUp = yield* seedTask("fast-follow-up", {
      childThreadId: fastThread,
      role: "review",
      startedAt: at(30),
      completedAt: at(35),
    });
    yield* seedTurn({
      threadId: fastThread,
      ordinal: 2,
      taskId: followUp,
      model: "actual-other",
      usage: usage(7, 3),
    });

    // Compacting the idle thread later is no request, so its run names no task.
    yield* seedTurn({
      threadId: fastThread,
      ordinal: 3,
      requestedAt: at(40),
      model: "compacting-model",
      usage: usage(5_000, 5_000),
    });

    const slowThread = ThreadId.make("thread:slow");
    yield* seedThread(slowThread, {
      ...childOf("node:slow"),
      pullRequests: [pullRequest(4, { checksState: null })],
    });
    yield* seedTask("slow", { childThreadId: slowThread, role: "review" });
    yield* seedTurn({
      threadId: slowThread,
      ordinal: 1,
      model: "actual-slow",
      usage: usage(50, 5),
    });
    // A continuation of the original request names no task either, but runs before the task ends.
    yield* seedTurn({
      threadId: slowThread,
      ordinal: 2,
      requestedAt: at(15),
      model: "actual-slow",
    });

    yield* seedTask("native", { origin: "provider_native" });
    yield* seedTask("cancelled", { status: "cancelled" });
    yield* seedTask("failed", { status: "failed" });
    yield* seedTask("waiting", { status: "waiting", completedAt: null });

    const work = yield* read();
    assert.isFalse(work.truncated);
    assert.deepEqual(Object.fromEntries(work.tasks.map((task) => [task.taskId, task.status])), {
      "node:fast-follow-up": "completed",
      "node:fast": "completed",
      "node:slow": "completed",
      "node:cancelled": "cancelled",
      "node:failed": "failed",
      "node:waiting": "unfinished",
    });

    const fast = work.byId.get("node:fast");
    assert.equal(fast?.role, "review");
    assert.equal(fast?.requestedModel, "requested-model");
    assert.deepEqual(fast?.executedModels, ["actual-fast"]);
    assert.deepEqual(fast?.usage, { inputTokens: 100, outputTokens: 10, complete: true });
    assert.isFalse(fast?.followUp);
    // The thread's pull requests count once, for the request that left them as they are.
    assert.deepEqual(fast?.pullRequests, []);

    const later = work.byId.get("node:fast-follow-up");
    assert.isTrue(later?.followUp);
    assert.deepEqual(later?.executedModels, ["actual-other"]);
    assert.deepEqual(later?.usage, { inputTokens: 7, outputTokens: 3, complete: true });
    assert.deepEqual(later?.pullRequests, [
      {
        url: "https://github.com/acme/widgets/pull/1",
        number: 1,
        state: "open",
        checksState: "failing",
        syncedAt: iso(30),
      },
    ]);

    const slow = work.byId.get("node:slow");
    assert.deepEqual(slow?.usage, { inputTokens: 50, outputTokens: 5, complete: false });
    assert.lengthOf(slow?.pullRequests ?? [], 1);
    assert.notProperty(slow?.pullRequests[0], "checksState");

    const cancelled = work.byId.get("node:cancelled");
    assert.deepEqual(cancelled?.executedModels, []);
    assert.notProperty(cancelled, "usage");
    assert.notProperty(cancelled, "role");

    assert.notInclude(JSON.stringify(work.tasks), "SECRET");
  }).pipe(Effect.provide(layerTest)),
);

it.effect("keeps to the window and drops what was deleted", () =>
  Effect.gen(function* () {
    const store = yield* ProjectionStore.ProjectionStoreV2;
    const deletedParent = ThreadId.make("thread:deleted-parent");
    const deletedChild = ThreadId.make("thread:deleted-child");
    yield* seedThread(parentThreadId);
    yield* seedThread(deletedParent);
    yield* seedThread(deletedChild, {
      ...childOf("node:orphan"),
      pullRequests: [pullRequest(1, { checksState: "passing" })],
    });
    yield* seedTurn({ threadId: deletedChild, ordinal: 1, model: "gone", usage: usage(1, 1) });
    yield* seedTask("before", { startedAt: at(9) });
    yield* seedTask("first", { startedAt: at(10) });
    yield* seedTask("after", { startedAt: at(20) });
    yield* seedTask("orphan", { startedAt: at(15), childThreadId: deletedChild });
    yield* seedTask("hidden", { startedAt: at(15), threadId: deletedParent });
    for (const threadId of [deletedParent, deletedChild]) {
      const { thread } = yield* store.getThreadProjection(threadId);
      yield* store.apply({
        id: eventId(),
        type: "thread.deleted",
        threadId,
        occurredAt: at(40),
        payload: { ...thread, deletedAt: at(40) },
      });
    }

    const work = yield* read({
      since: "2026-01-10T01:10:00+01:00",
      until: iso(20),
    });
    assert.deepEqual([...work.byId.keys()], ["node:orphan", "node:first"]);
    const orphan = work.byId.get("node:orphan");
    assert.isNull(orphan?.childThreadId);
    assert.deepEqual(orphan?.executedModels, []);
    assert.deepEqual(orphan?.pullRequests, []);
    assert.notProperty(orphan, "usage");
  }).pipe(Effect.provide(layerTest)),
);

it.effect(
  "reads the newest tasks through the start-time index and says when it left some out",
  () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* seedThread(parentThreadId);
      yield* seedTask("oldest", { startedAt: at(1) });
      yield* Effect.forEach(Array.from({ length: DELEGATED_WORK_MAX_TASKS }), (_, index) =>
        seedTask(`task-${index}`),
      );
      const statements: Array<string> = [];
      const tracer = Tracer.make({
        span(options) {
          const span = new Tracer.NativeSpan(options);
          const end = span.end.bind(span);
          span.end = (endTime, exit) => {
            end(endTime, exit);
            const query = span.attributes.get("db.query.text");
            if (typeof query === "string") statements.push(query);
          };
          return span;
        },
      });
      const work = yield* read().pipe(Effect.withTracer(tracer));
      assert.isTrue(work.truncated);
      assert.equal(work.byId.size, DELEGATED_WORK_MAX_TASKS);
      assert.isFalse(work.byId.has("node:oldest"));
      const statement = statements.find((text) => text.includes("recent AS MATERIALIZED"));
      assert.isDefined(statement);
      const plan = yield* sql.unsafe<{ readonly detail: string }>(
        `EXPLAIN QUERY PLAN ${statement}`,
      );
      const details = plan.map((row) => row.detail);
      assert.isTrue(
        details.some((detail) => /COVERING INDEX \S*subagents_thread_idx/.test(detail)),
        details.join("\n"),
      );
      assert.isFalse(
        details.some((detail) => /^SCAN (task|later|child|parent)\b/.test(detail)),
        details.join("\n"),
      );
    }).pipe(Effect.provide(layerTest)),
);
