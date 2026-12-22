import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  EventId,
  MessageId,
  type OrchestrationV2DelegatedFrom,
  type OrchestrationV2Run,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";

const instanceId = ProviderInstanceId.make("codex");
const driver = ProviderDriverKind.make("codex");
const modelSelection = { instanceId, model: "gpt-5.4" };
const adapter = {
  instanceId,
  driver,
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("Runs here never reach a provider"),
} as ProviderAdapter.ProviderAdapterV2["Service"];

const layerOn = (
  layerDatabase: typeof SqlitePersistence.layerMemory,
  delegationLimits?: { delegateTaskMaxDepth: number; delegateTaskMaxLiveChildren: number },
) =>
  ProviderReplayHarness.layerWithRegistry(
    { name: "delegation-limits" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    {
      databaseLayer: layerDatabase,
      runEffectWorker: false,
      ...(delegationLimits === undefined ? {} : { delegationLimits }),
    },
  );
const layerDefaults = layerOn(SqlitePersistence.layerMemory);

/** A top-level thread with a live run, as when its agent calls delegate_task. */
const startParent = Effect.fnUntraced(function* (
  name: string,
  delegatedFrom?: OrchestrationV2DelegatedFrom,
) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const threadId = ThreadId.make(`thread:${name}`);
  yield* orchestrator.dispatch({
    type: "thread.create",
    commandId: CommandId.make(`create:${name}`),
    threadId,
    projectId: ProjectId.make("project:delegation-limits"),
    title: name,
    modelSelection,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdBy: "user",
    creationSource: "web",
    ...(delegatedFrom === undefined
      ? {}
      : { delegatedFrom, linkOrigin: { sessionId: "session:laptop" as never, label: "Laptop" } }),
  });
  yield* send(threadId, "start");
  return threadId;
});

const send = Effect.fnUntraced(function* (threadId: ThreadId, text: string) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  yield* orchestrator.dispatch({
    type: "message.dispatch",
    commandId: CommandId.make(`send:${threadId}:${text}`),
    threadId,
    messageId: MessageId.make(`message:${threadId}:${text}`),
    text,
    attachments: [],
    dispatchMode: { type: "start_immediately" },
    createdBy: "user",
    creationSource: "web",
  });
});

const delegate = Effect.fnUntraced(function* (parentThreadId: ThreadId, id: string) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const parentRun = (yield* orchestrator.getThreadProjection(parentThreadId)).runs.at(-1)!;
  const result = yield* orchestrator.dispatch({
    type: "delegated_task.request",
    commandId: CommandId.make(`delegate:${id}`),
    parentThreadId,
    parentRunId: parentRun.id,
    parentNodeId: parentRun.rootNodeId!,
    task: id,
    modelSelection,
    runtimeMode: "full-access",
    interactionMode: "default",
    completionWake: "always",
    createdBy: "agent",
    creationSource: "mcp",
  });
  const created = result.storedEvents.find((stored) => stored.event.type === "thread.created");
  return { childThreadId: created!.event.threadId, replayed: result.replayed === true };
});

const recordLinkedTask = Effect.fnUntraced(function* (
  parentThreadId: ThreadId,
  id: string,
  remoteThread = id,
) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const parentRun = (yield* orchestrator.getThreadProjection(parentThreadId)).runs.at(-1)!;
  yield* orchestrator.dispatch({
    type: "delegated_task.remote.request",
    commandId: CommandId.make(`delegate:${id}`),
    parentThreadId,
    parentRunId: parentRun.id,
    parentNodeId: parentRun.rootNodeId!,
    task: id,
    driver: ProviderDriverKind.make("remote"),
    modelSelection,
    remoteChild: {
      environmentId: EnvironmentId.make("environment:box"),
      threadId: ThreadId.make(`thread:box:${remoteThread}`),
      label: "Box",
    },
  });
});

const reserve = Effect.fnUntraced(function* (parentThreadId: ThreadId, id: string) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  return yield* orchestrator.reserveDelegatedTask({
    commandId: CommandId.make(`delegate:${id}`),
    parentThreadId,
  });
});

const tasksOf = Effect.fnUntraced(function* (parentThreadId: ThreadId) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  return (yield* orchestrator.getThreadProjection(parentThreadId)).subagents;
});

/** Waits for the parent to hear that the child's task ended. */
const awaitEnded = Effect.fnUntraced(function* (parentThreadId: ThreadId, childThreadId: ThreadId) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  yield* orchestrator
    .streamStoredEventsFrom({
      threadId: parentThreadId,
      afterSequence: 0,
      eventType: "subagent.updated",
    })
    .pipe(
      Stream.filter(
        ({ event }) =>
          event.type === "subagent.updated" &&
          event.payload.childThreadId === childThreadId &&
          event.payload.result !== null,
      ),
      Stream.runHead,
    );
});

const endRun = Effect.fnUntraced(function* (
  threadId: ThreadId,
  status: OrchestrationV2Run["status"],
) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const sink = yield* EventSink.EventSinkV2;
  const run = (yield* orchestrator.getThreadProjection(threadId)).runs.at(-1)!;
  const now = yield* DateTime.now;
  yield* sink.write({
    commandId: CommandId.make(`end:${run.id}`),
    events: [
      {
        id: EventId.make(`event:end:${run.id}`),
        type: "run.updated",
        threadId,
        runId: run.id,
        providerInstanceId: instanceId,
        occurredAt: now,
        payload: { ...run, status, startedAt: now, completedAt: now },
      },
    ],
  });
});

const refusal = <A, R>(effect: Effect.Effect<A, Orchestrator.OrchestratorV2Error, R>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => error._tag),
  );

it.layer(layerDefaults)("default delegation limits", (it) => {
  it.effect("admits eight of twelve concurrent delegations and charges a retry once", () =>
    Effect.gen(function* () {
      const parent = yield* startParent("concurrent");
      const ids = Array.from({ length: 12 }, (_, index) => `concurrent-${index}`);
      const results = yield* Effect.forEach(ids, (id) => Effect.result(delegate(parent, id)), {
        concurrency: "unbounded",
      });
      const admitted = ids.filter((_, index) => Result.isSuccess(results[index]!));
      const refused = ids.filter((_, index) => Result.isFailure(results[index]!));
      assert.equal(admitted.length, 8);
      for (const result of results) {
        if (Result.isFailure(result)) {
          assert.equal(result.failure._tag, "OrchestratorLiveDelegatedTaskLimitError");
        }
      }

      // At the limit, a retry of an accepted request still answers, and starts nothing.
      assert.isTrue((yield* delegate(parent, admitted[0]!)).replayed);
      assert.equal((yield* tasksOf(parent)).length, 8);

      // The refused request was not recorded as rejected, so the same id works once a slot frees.
      const child = (yield* tasksOf(parent))[0]!.childThreadId!;
      yield* endRun(child, "failed");
      yield* awaitEnded(parent, child);
      assert.isFalse((yield* delegate(parent, refused[0]!)).replayed);
      assert.equal(
        yield* refusal(delegate(parent, refused[1]!)),
        "OrchestratorLiveDelegatedTaskLimitError",
      );
    }),
  );

  it.effect("counts a child once however many follow-ups it has open", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const parent = yield* startParent("follow-ups");
      yield* recordLinkedTask(parent, "follow-ups", "shared");
      yield* orchestrator.dispatch({
        type: "delegated_task.remote.complete",
        commandId: CommandId.make("complete:follow-ups"),
        parentThreadId: parent,
        taskId: (yield* tasksOf(parent))[0]!.id,
        status: "completed",
        result: "Done there.",
        stoppedThere: "ran-out",
      });
      for (let index = 0; index < 8; index++) {
        yield* recordLinkedTask(parent, `follow-up-${index}`, "shared");
      }
      yield* delegate(parent, "beside-follow-ups");
    }),
  );

  it.effect("refuses a fourth level, counting ancestors that ended or were deleted", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const top = yield* startParent("deep");
      const first = (yield* delegate(top, "deep-1")).childThreadId;
      const second = (yield* delegate(first, "deep-2")).childThreadId;
      const third = (yield* delegate(second, "deep-3")).childThreadId;
      assert.equal(
        yield* refusal(delegate(third, "deep-4")),
        "OrchestratorDelegationDepthLimitError",
      );
      assert.equal(
        yield* refusal(Effect.scoped(reserve(third, "deep-4-linked"))),
        "OrchestratorDelegationDepthLimitError",
      );

      yield* endRun(first, "completed");
      yield* orchestrator.dispatch({
        type: "thread.delete",
        commandId: CommandId.make("delete:deep-1"),
        threadId: first,
      });
      assert.equal(
        yield* refusal(delegate(third, "deep-4-after-delete")),
        "OrchestratorDelegationDepthLimitError",
      );
      assert.equal((yield* tasksOf(third)).length, 0);
    }),
  );
});

const oneChild = layerOn(SqlitePersistence.layerMemory, {
  delegateTaskMaxDepth: 2,
  delegateTaskMaxLiveChildren: 1,
});

it.layer(oneChild)("configured delegation limits", (it) => {
  it.effect.each(["completed", "failed", "interrupted", "cancelled", "deleted"] as const)(
    "a child that ends %s frees its slot",
    (ending) =>
      Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const parent = yield* startParent(`release-${ending}`);
        const { childThreadId } = yield* delegate(parent, `release-${ending}-1`);
        assert.equal(
          yield* refusal(delegate(parent, `release-${ending}-2`)),
          "OrchestratorLiveDelegatedTaskLimitError",
        );
        if (ending === "deleted") {
          yield* orchestrator.dispatch({
            type: "thread.delete",
            commandId: CommandId.make("delete:release"),
            threadId: childThreadId,
          });
        } else {
          yield* endRun(childThreadId, ending);
        }
        yield* awaitEnded(parent, childThreadId);
        yield* delegate(parent, `release-${ending}-2`);
      }),
  );

  it.effect("a task in a linked environment holds a slot from before its launch to its end", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const parent = yield* startParent("linked");
      const launching = yield* Deferred.make<void>();
      const failLaunch = yield* Deferred.make<void>();
      const failed = yield* reserve(parent, "linked-1").pipe(
        Effect.andThen(Deferred.succeed(launching, undefined)),
        Effect.andThen(Deferred.await(failLaunch)),
        Effect.scoped,
        Effect.forkChild,
      );
      yield* Deferred.await(launching);
      assert.equal(
        yield* refusal(Effect.scoped(reserve(parent, "other"))),
        "OrchestratorLiveDelegatedTaskLimitError",
      );
      // The same request again shares the slot, and leaves it held when it ends first.
      yield* Effect.scoped(reserve(parent, "linked-1"));
      assert.equal(
        yield* refusal(delegate(parent, "linked-2")),
        "OrchestratorLiveDelegatedTaskLimitError",
      );
      // A launch that never recorded its task gives the slot back.
      yield* Deferred.succeed(failLaunch, undefined);
      yield* Fiber.join(failed);

      yield* reserve(parent, "linked-1").pipe(
        Effect.andThen(recordLinkedTask(parent, "linked-1")),
        Effect.scoped,
      );
      assert.equal(
        yield* refusal(delegate(parent, "linked-2")),
        "OrchestratorLiveDelegatedTaskLimitError",
      );
      const [task] = yield* tasksOf(parent);
      yield* orchestrator.dispatch({
        type: "delegated_task.remote.complete",
        commandId: CommandId.make("complete:linked-1"),
        parentThreadId: parent,
        taskId: task!.id,
        status: "completed",
        result: "Done there.",
        stoppedThere: "ran-out",
      });
      // A retry of the finished request is answered from its receipt and takes no slot.
      yield* reserve(parent, "linked-1").pipe(
        Effect.andThen(delegate(parent, "linked-2")),
        Effect.scoped,
      );
      // A message already sent to the finished thread there is recorded even at the limit.
      yield* recordLinkedTask(parent, "linked-follow-up", "linked-1");
      assert.equal((yield* tasksOf(parent)).length, 3);
    }),
  );

  it.effect("counts the depth a linked environment delegated from", () =>
    Effect.gen(function* () {
      const from = {
        environmentId: EnvironmentId.make("environment:laptop"),
        threadId: ThreadId.make("thread:laptop"),
        title: "Laptop",
      };
      const atLimit = yield* startParent("from-depth-2", { ...from, depth: 2 });
      assert.equal(
        yield* refusal(delegate(atLimit, "from-depth-2")),
        "OrchestratorDelegationDepthLimitError",
      );
      // An older environment sends no depth, so its task is one level deep.
      const older = yield* startParent("from-older", from);
      assert.deepEqual(yield* Effect.scoped(reserve(older, "from-older")), { childDepth: 2 });
      const child = (yield* delegate(older, "from-older")).childThreadId;
      assert.equal(
        yield* refusal(delegate(child, "from-older-child")),
        "OrchestratorDelegationDepthLimitError",
      );
    }),
  );
});

it.effect("both limits hold after a restart", () =>
  Effect.gen(function* () {
    const database = Layer.succeedContext(yield* Layer.build(SqlitePersistence.layerMemory));
    const boot = Layer.fresh(
      layerOn(database, { delegateTaskMaxDepth: 1, delegateTaskMaxLiveChildren: 1 }),
    );
    const { parent, child } = yield* Effect.gen(function* () {
      const parent = yield* startParent("restart");
      return { parent, child: (yield* delegate(parent, "restart-1")).childThreadId };
    }).pipe(Effect.provide(boot));
    yield* Effect.gen(function* () {
      assert.equal(
        yield* refusal(delegate(parent, "restart-2")),
        "OrchestratorLiveDelegatedTaskLimitError",
      );
      assert.equal(
        yield* refusal(delegate(child, "restart-3")),
        "OrchestratorDelegationDepthLimitError",
      );
    }).pipe(Effect.provide(boot));
  }).pipe(Effect.scoped),
);
