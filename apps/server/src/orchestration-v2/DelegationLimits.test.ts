import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { SecretResolver } from "@t3tools/secret-provider-core/server/SecretResolver";
import { ChildProcessSpawner } from "effect/process";
import { assignmentSnapshot } from "../bots/AssignmentSnapshot.ts";
import { EffectOutboxV2 } from "./EffectOutbox.ts";
import * as AssignmentCheck from "../bots/AssignmentCheck.ts";
import { ProjectionStoreV2, layer as projectionLayer } from "./ProjectionStore.ts";
import * as AssignmentChats from "../bots/AssignmentChats.ts";
import * as SideHistory from "../bots/SideHistory.ts";
import * as Bots from "../bots/BotService.ts";
import { testResolver } from "../bots/fixture.ts";
import { ServerConfig } from "../config.ts";
import {
  CheckpointId,
  CheckpointScopeId,
  CheckpointRef,
  CommandId,
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  EventId,
  MessageId,
  type BotBinding,
  type BotProfile,
  type FollowUpCheck,
  type TeamMemberRef,
  type OrchestrationV2Command,
  type OrchestrationV2DelegatedFrom,
  type OrchestrationV2Run,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderTurnId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Scope from "effect/Scope";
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
  bot?: BotBinding,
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
    ...(bot && { bot }),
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

const delegate = Effect.fnUntraced(function* (
  parentThreadId: ThreadId,
  id: string,
  assignment?: { teammate?: TeamMemberRef; sha: string },
) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const parentRun = (yield* orchestrator.getThreadProjection(parentThreadId)).runs.at(-1)!;
  const result = yield* orchestrator.dispatch({
    type: "delegated_task.request",
    ...(assignment?.teammate && { teammate: assignment.teammate }),
    ...(assignment && {
      workspaceStrategy: { type: "worktree", baseRef: assignment.sha, startFromOrigin: false },
    }),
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

type MessageCommand = Extract<OrchestrationV2Command, { readonly type: "message.dispatch" }>;

/** A `t3_thread_send` from the parent's agent to its child, unless `sender` says otherwise. */
const followUp = Effect.fnUntraced(function* (
  parentThreadId: ThreadId,
  childThreadId: ThreadId,
  id: string,
  sender: Partial<MessageCommand> = { senderThreadId: parentThreadId },
) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  return yield* orchestrator.dispatch({
    type: "message.dispatch",
    commandId: CommandId.make(`follow-up:${id}`),
    threadId: childThreadId,
    messageId: MessageId.make(`message:follow-up:${id}`),
    text: id,
    attachments: [],
    dispatchMode: { type: "start_immediately" },
    createdBy: "agent",
    creationSource: "mcp",
    ...sender,
  });
});

/** Delegates a task and finishes it, so its child is idle and holds no slot. */
const finishedChild = Effect.fnUntraced(function* (parentThreadId: ThreadId, id: string) {
  const { childThreadId } = yield* delegate(parentThreadId, id);
  yield* endRun(childThreadId, "completed");
  yield* awaitEnded(parentThreadId, childThreadId);
  return childThreadId;
});

const tasksOf = Effect.fnUntraced(function* (parentThreadId: ThreadId) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  return (yield* orchestrator.getThreadProjection(parentThreadId)).subagents;
});

/** Waits for the parent to hear that the child's task ended. */
const awaitEnded = Effect.fnUntraced(function* (
  parentThreadId: ThreadId,
  childThreadId: ThreadId,
  afterSequence = 0,
) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  yield* orchestrator
    .streamStoredEventsFrom({
      threadId: parentThreadId,
      afterSequence,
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

  it.effect("refuses a follow-up to a finished child until a slot opens, then starts it once", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const parent = yield* startParent("reopen");
      const first = yield* finishedChild(parent, "reopen-1");
      const second = (yield* delegate(parent, "reopen-2")).childThreadId;
      const before = yield* orchestrator.getThreadProjection(first);

      assert.equal(
        yield* refusal(followUp(parent, first, "reopen-1-again")),
        "OrchestratorLiveDelegatedTaskLimitError",
      );
      assert.deepEqual(yield* orchestrator.getThreadProjection(first), before);
      assert.equal((yield* tasksOf(parent)).length, 2);

      yield* endRun(second, "completed");
      yield* awaitEnded(parent, second);
      assert.isUndefined((yield* followUp(parent, first, "reopen-1-again")).replayed);
      assert.isTrue((yield* followUp(parent, first, "reopen-1-again")).replayed);
      assert.equal((yield* orchestrator.getThreadProjection(first)).runs.length, 2);
      assert.equal((yield* tasksOf(parent)).length, 3);
      assert.equal(
        yield* refusal(delegate(parent, "reopen-3")),
        "OrchestratorLiveDelegatedTaskLimitError",
      );
    }),
  );

  it.effect("gives the last slot to one of two simultaneous follow-ups", () =>
    Effect.gen(function* () {
      const parent = yield* startParent("race");
      const children = [
        yield* finishedChild(parent, "race-1"),
        yield* finishedChild(parent, "race-2"),
      ];
      const results = yield* Effect.forEach(
        children,
        (child) => Effect.result(followUp(parent, child, `race:${child}`)),
        { concurrency: "unbounded" },
      );
      assert.deepEqual(results.map(Result.isSuccess).toSorted(), [false, true]);
      assert.equal((yield* tasksOf(parent)).length, 3);
    }),
  );

  it.effect("at the limit, still delivers to a live child, from people and from wakes", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const parent = yield* startParent("exempt");
      const typedInto = yield* finishedChild(parent, "exempt-1");
      const woken = yield* finishedChild(parent, "exempt-2");
      const live = (yield* delegate(parent, "exempt-3")).childThreadId;

      yield* followUp(parent, live, "exempt-live", {
        senderThreadId: parent,
        dispatchMode: { type: "queue_after_active" },
      });
      yield* followUp(parent, typedInto, "exempt-user", {
        createdBy: "user",
        creationSource: "web",
      });
      yield* followUp(parent, woken, "exempt-wake", {
        creationSource: "server",
        dispatchMode: { type: "queue_after_active" },
        notification: {
          source: { kind: "background_task" },
          outcome: "completed",
          summary: "Background work finished",
        },
      });
      for (const child of [live, typedInto, woken]) {
        assert.equal((yield* orchestrator.getThreadProjection(child)).runs.length, 2);
      }
    }),
  );

  it.effect("a task in a linked environment holds a slot from before its launch to its end", () =>
    Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const parent = yield* startParent("linked");
      const launch = yield* Scope.make();
      yield* reserve(parent, "linked-1").pipe(Scope.provide(launch));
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
      yield* Scope.close(launch, Exit.void);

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

const assignmentBots = Layer.merge(Bots.layer, projectionLayer).pipe(
  Layer.provideMerge(SqlitePersistence.layerMemory),
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "bot-assignment-" })),
  Layer.provide(Layer.succeed(SecretResolver, testResolver(undefined))),
  Layer.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
);

it.effect(
  "pins a fresh assignment to this lead, worker, source and project and rejects stale authority",
  () => {
    return Effect.gen(function* () {
      const service = yield* Bots.BotService;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const profile: BotProfile = {
        name: "Bolt",
        avatar: "Bolt",
        enabled: true,
        soul: "Private lead text.",
        kind: "coding",
        memoryMode: "manual",
        grants: [],
        modelSelection: null,
      };
      const lead = yield* service.write({ type: "create", profile });
      const other = yield* service.write({ type: "create", profile });
      const add = (owner: TeamMemberRef, kind: "coding" | "bot") =>
        service.write({
          type: "addTeammate",
          lead: owner,
          role: "Tester",
          profile: { ...profile, kind, name: "Scout", soul: "Only test the assigned files." },
        });
      const scout = yield* add(lead, "coding");
      const foreign = yield* add(other, "coding");
      const writer = yield* add(lead, "bot");
      const projectId = ProjectId.make("project:delegation-limits");
      const parent = yield* startParent("lead", undefined, { ...lead, home: false, projectId });
      const sha = "a".repeat(40);
      for (const [index, assignment] of [
        { teammate: writer, sha },
        { teammate: foreign, sha },
        { teammate: scout, sha: "main" },
      ].entries()) {
        assert.equal(
          yield* refusal(delegate(parent, "invalid-" + index, assignment)),
          "OrchestratorDispatchError",
        );
      }
      const task = yield* delegate(parent, "review", { teammate: scout, sha });
      const child = (yield* orchestrator.getThreadProjection(task.childThreadId)).thread;
      assert.deepEqual(child.bot, {
        ...scout,
        home: false,
        leadId: lead.id,
        projectId,
        connectorAccess: "none",
      });
      assert.deepEqual(child.botAssignment, {
        lead,
        projectId,
        sourceRevision: sha,
        automatic: true,
        member: { ...scout, name: "Scout", role: "Tester" },
      });
      const assignments = (yield* orchestrator.getThreadProjection(parent)).subagents;
      assert.lengthOf(assignments, 1);
      assert.deepEqual(assignments[0]?.botAssignment, child.botAssignment);
      assert.deepEqual(
        (yield* orchestrator.getThreadShell(task.childThreadId))?.botAssignment,
        child.botAssignment,
      );
      assert.isTrue((yield* delegate(parent, "review", { teammate: scout, sha })).replayed);
      const prepare = service.prepareTurn({
        thread: child,
        query: "test",
        driver: "codex",
        runId: RunId.make("test"),
      });
      const text = yield* prepare;
      assert.include(text, "Only test the assigned files.");
      assert.notInclude(text, profile.soul);
      const assign = service.assign({ parent: child, sourceRevision: sha, automatic: true });
      assert.strictEqual((yield* Effect.flip(assign)).code, "invalid");
      const note = yield* service.write({
        type: "memory",
        ...scout,
        leadId: lead.id,
        change: { action: "remember", text: "Test subtitles.", projectId, sourceThreadId: null },
      });
      assert.include(yield* prepare, "Test subtitles.");
      yield* service.write({ ...note, type: "enable", leadId: lead.id, enabled: false });
      assert.strictEqual((yield* Effect.flip(prepare)).code, "disabled");
      const temporary = yield* delegate(parent, "temporary", { sha });
      const temp = (yield* orchestrator.getThreadProjection(temporary.childThreadId)).thread;
      assert.isUndefined(temp.bot);
      assert.strictEqual(temp.botAssignment?.lead.id, lead.id);
      const instructions = yield* service.prepareTurn({
        thread: temp,
        query: "test",
        driver: "codex",
        runId: RunId.make("temporary"),
      });
      assert.notInclude(instructions, profile.soul);
      assert.notInclude(instructions, "Test subtitles.");
      const last = yield* Effect.forEach(
        ["last-a", "last-b"],
        (id) => Effect.result(delegate(parent, id, { sha })),
        { concurrency: "unbounded" },
      );
      assert.lengthOf(last.filter(Result.isSuccess), 1);
      assert.equal(last.find(Result.isFailure)?.failure._tag, "OrchestratorDispatchError");
      yield* service.write({
        ...lead,
        type: "update",
        profile: { ...profile, autoDelegate: false },
      });
      const reload = (yield* orchestrator.getThreadProjection(parent)).thread;
      assert.include((yield* Effect.flip(service.automaticTarget(reload))).message, "off");
      assert.equal(yield* refusal(delegate(parent, "off", { sha })), "OrchestratorDispatchError");
    }).pipe(Effect.provide(layerDefaults.pipe(Layer.provideMerge(assignmentBots))));
  },
);

const sideFixture = () =>
  Effect.gen(function* () {
    const bots = yield* Bots.BotService;
    const engine = yield* Orchestrator.OrchestratorV2;
    const profile: BotProfile = {
      name: "Bolt",
      avatar: "Bolt",
      enabled: true,
      soul: "Lead.",
      kind: "coding",
      memoryMode: "manual",
      grants: [],
      modelSelection: null,
    };
    const lead = yield* bots.write({ type: "create", profile });
    const scout = yield* bots.write({
      type: "addTeammate",
      lead,
      role: "Tester",
      profile: { ...profile, name: "Scout" },
    });
    const projectId = ProjectId.make("project:delegation-limits");
    const threadId = yield* startParent("bolt", undefined, { ...lead, home: false, projectId });
    const { childThreadId } = yield* delegate(threadId, "check", {
      teammate: scout,
      sha: "b".repeat(40),
    });
    const snapshot = () =>
      Effect.forEach([threadId, childThreadId], (id) => engine.getThreadProjection(id));
    const before = yield* snapshot();
    const task = before[0]!.subagents[0]!;
    const target = {
      threadId,
      childThreadId,
      taskId: task.id,
      runId: task.runId!,
      assignment: task.botAssignment!,
    };
    const history = yield* SideHistory.make;
    const chats = AssignmentChats.make({
      history,
      bots,
      engine,
      settings: {
        getSettings: Effect.succeed(DEFAULT_SERVER_SETTINGS),
        streamChanges: Stream.empty,
      },
      generation: {},
    });
    const input = {
      id: "76b4876d-d28b-45df-b346-8b789ebfe52e",
      action: "ask" as const,
      text: "What happened?",
    };
    return {
      chats,
      bots,
      history,
      target,
      lead,
      scout,
      before,
      snapshot,
      input,
      threadId,
      childThreadId,
    };
  });

it.effect("keeps interrupted private work paused until the user resumes that run", () =>
  Effect.gen(function* () {
    const { target, before, threadId, childThreadId, snapshot, chats, input } =
      yield* sideFixture();
    yield* endRun(threadId, "completed");
    yield* endRun(childThreadId, "interrupted");
    yield* awaitEnded(threadId, childThreadId);
    const [parent] = yield* snapshot();
    const task = parent!.subagents[0]!;
    assert.equal(task.status, "interrupted");
    assert.equal(task.botPause?.runId, before[1]!.runs[0]!.id);
    assert.isNull(parent!.runs[0]!.delegatedCompletion?.delivery ?? null);
    yield* chats.post(target, input);
    const [after, child] = yield* snapshot();
    assert.equal(after!.subagents[0]!.botPause?.runId, task.botPause?.runId);
    assert.lengthOf(child!.runs, 1);
  }).pipe(Effect.provide(layerDefaults.pipe(Layer.provideMerge(assignmentBots)))),
);

it.effect(
  "keeps paused work through a handoff until the user resumes the original assignment",
  () =>
    Effect.gen(function* () {
      const { target, before, threadId, childThreadId, snapshot, lead, chats, input } =
        yield* sideFixture();
      const engine = yield* Orchestrator.OrchestratorV2;
      yield* endRun(threadId, "completed");
      yield* endRun(childThreadId, "interrupted");
      yield* awaitEnded(threadId, childThreadId);
      const request = {
        threadId,
        leadId: lead.id,
        sourceRunId: target.runId,
        projectId: target.assignment.projectId,
        branch: before[0]!.thread.branch,
      };
      const first = yield* engine.botSession({ ...request, text: "Keep the original goal." });
      assert.equal(first.brief.jobs[0]?.id, target.taskId);
      assert.equal(first.brief.next, "paused");
      yield* send(threadId, "What is left?");
      yield* endRun(threadId, "completed");
      yield* chats.post(target, input);
      const [parent, child] = yield* snapshot();
      assert.deepEqual(
        child!.runs.map((run) => run.status),
        ["interrupted"],
      );
      const next = parent!.runs.at(-1)!;
      assert.notEqual(next.id, target.runId);
      const review = engine.botSession({ ...request, sourceRunId: next.id });
      const second = yield* review;
      assert.deepEqual(second.brief.jobs, first.brief.jobs);
      assert.equal(second.brief.jobs[0]?.state, "stopped");
      assert.equal(second.brief.next, "paused");
      const result = yield* engine.dispatch({
        type: "bot.assignment.resume",
        commandId: CommandId.make("resume-after-handoff"),
        threadId,
        modelSelection,
        request: { target, pausedRunId: child!.runs[0]!.id },
      });
      const active = yield* review;
      assert.deepEqual(
        active.brief.jobs.map((job) => [job.id, job.state]),
        [[target.taskId, "working"]],
      );
      yield* endRun(childThreadId, "completed");
      yield* awaitEnded(threadId, childThreadId, result.sequence);
      const [finished, worker] = yield* snapshot();
      assert.equal(worker!.runs.length, 2);
      assert.deepEqual(finished!.runs[0]!.delegatedCompletion?.delivery?.taskIds, [target.taskId]);
      assert.isUndefined(finished!.runs[1]!.delegatedCompletion);
    }).pipe(Effect.provide(layerDefaults.pipe(Layer.provideMerge(assignmentBots)))),
);

it.effect("only resumes the matching assignment in the original project and checkout", () =>
  Effect.gen(function* () {
    const { target, before, threadId, childThreadId } = yield* sideFixture();
    const store = yield* ProjectionStoreV2;
    const engine = yield* Orchestrator.OrchestratorV2;
    yield* endRun(threadId, "completed");
    yield* endRun(childThreadId, "interrupted");
    yield* awaitEnded(threadId, childThreadId);
    const request = { target, pausedRunId: before[1]!.runs[0]!.id };
    const resume = AssignmentCheck.pausedAssignment(store, request);
    assert.equal((yield* resume)?.task.id, target.taskId);
    assert.isNull(
      yield* AssignmentCheck.pausedAssignment(store, { ...request, pausedRunId: target.runId }),
    );
    assert.isNull(
      yield* AssignmentCheck.pausedAssignment(store, {
        ...request,
        target: { ...target, assignment: { ...target.assignment, sourceRevision: "d".repeat(40) } },
      }),
    );
    yield* engine.dispatch({
      type: "thread.metadata.update",
      commandId: CommandId.make("switch-checkout"),
      threadId: childThreadId,
      worktreePath: "/test/unrelated",
    });
    assert.isNull(yield* resume);
  }).pipe(Effect.provide(layerDefaults.pipe(Layer.provideMerge(assignmentBots)))),
);

it.effect.each([true, false])("resumes the original worker once with checkout ready %s", (ready) =>
  Effect.gen(function* () {
    const { target, before, threadId, childThreadId, snapshot } = yield* sideFixture();
    const engine = yield* Orchestrator.OrchestratorV2;
    const original = before[1]!.runs[0]!;
    if (ready) {
      yield* engine.dispatch({
        type: "thread.metadata.update",
        commandId: CommandId.make("choose-branch"),
        threadId: childThreadId,
        branch: "loopy/check",
        worktreePath: "/test/check",
      });
      yield* engine.dispatch({
        type: "prepared-run.release",
        commandId: CommandId.make("release"),
        threadId: childThreadId,
        runId: original.id,
      });
    }
    yield* endRun(threadId, "completed");
    yield* endRun(childThreadId, ready ? "interrupted" : "cancelled");
    yield* awaitEnded(threadId, childThreadId);
    const command = {
      type: "bot.assignment.resume" as const,
      commandId: CommandId.make("resume"),
      threadId,
      modelSelection,
      request: { target, pausedRunId: original.id },
    };
    const results = yield* Effect.all([engine.dispatch(command), engine.dispatch(command)], {
      concurrency: 2,
    });
    assert.lengthOf(
      results.filter((result) => result.replayed),
      1,
    );
    assert.isTrue(
      yield* Effect.isFailure(
        engine.dispatch({ ...command, commandId: CommandId.make("duplicate") }),
      ),
    );
    const [parent, child] = yield* snapshot();
    assert.lengthOf(child!.runs, 2);
    const run = child!.runs[1]!;
    assert.equal(run.status, ready ? "starting" : "preparing");
    assert.equal(run.delegatedTaskId, target.taskId);
    if (ready) {
      assert.equal(run.manualContinuationOfRunId, original.id);
      assert.equal(child!.thread.worktreePath, "/test/check");
    } else assert.deepEqual(run.workspacePreparation, original.workspacePreparation);
    assert.lengthOf(parent!.subagents, 1);
    const task = parent!.subagents[0]!;
    assert.equal(task.id, target.taskId);
    assert.equal(task.status, "running");
    assert.isUndefined(task.botPause);
    assert.isNull(task.result);
    assert.equal(parent!.turnItems.find((item) => item.type === "subagent")?.status, "running");
    yield* endRun(childThreadId, "completed");
    yield* awaitEnded(threadId, childThreadId, results[0].sequence);
    const [finished] = yield* snapshot();
    assert.equal(finished!.subagents[0]!.status, "completed");
    assert.deepEqual(finished!.runs[0]!.delegatedCompletion?.delivery?.taskIds, [target.taskId]);
  }).pipe(Effect.provide(layerDefaults.pipe(Layer.provideMerge(assignmentBots)))),
);

it.effect.each(["ready", "preparing", "disabled"] as const)(
  "checks the current worker and checkout before resuming a %s assignment",
  (state) =>
    Effect.gen(function* () {
      const { bots, history, target, before, threadId, childThreadId, lead, scout, snapshot } =
        yield* sideFixture();
      const engine = yield* Orchestrator.OrchestratorV2;
      const pausedRunId = before[1]!.runs[0]!.id;
      if (state !== "preparing") {
        yield* engine.dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make("choose-branch"),
          threadId: childThreadId,
          worktreePath: "/test/scout",
          branch: "loopy/check",
        });
        yield* engine.dispatch({
          type: "prepared-run.release",
          commandId: CommandId.make("ready"),
          threadId: childThreadId,
          runId: pausedRunId,
        });
      }
      yield* endRun(childThreadId, state === "preparing" ? "cancelled" : "interrupted");
      yield* awaitEnded(threadId, childThreadId);
      const prepared: RunId[] = [];
      let matching = false;
      const chats = AssignmentChats.make({
        history,
        bots,
        engine,
        settings: {
          getSettings: Effect.succeed(DEFAULT_SERVER_SETTINGS),
          streamChanges: Stream.empty,
        },
        generation: {},
        checkoutMatches: (cwd, branch, base) => {
          assert.equal(cwd, "/test/scout");
          assert.equal(branch, "loopy/check");
          assert.equal(base, target.assignment.sourceRevision);
          return Effect.succeed(matching);
        },
        launcher: {
          dispatch: engine.dispatch,
          prepareRun: ({ runId }) =>
            Effect.sync(() => {
              prepared.push(runId);
            }),
        },
      });
      const resume = chats.resume({ target, pausedRunId });
      if (state === "disabled") {
        yield* bots.write({ ...scout, type: "enable", enabled: false, leadId: lead.id });
        assert.equal((yield* Effect.flip(resume)).code, "disabled");
        assert.lengthOf((yield* snapshot())[1]!.runs, 1);
        return;
      }
      if (state === "ready") {
        assert.equal((yield* Effect.flip(resume)).code, "conflict");
        matching = true;
      }
      yield* resume;
      const [, child] = yield* snapshot();
      assert.lengthOf(child!.runs, 2);
      assert.deepEqual(prepared, state === "preparing" ? [child!.runs[1]!.id] : []);
    }).pipe(Effect.provide(layerDefaults.pipe(Layer.provideMerge(assignmentBots)))),
);

const finishAssignment = Effect.fnUntraced(function* () {
  const side = yield* sideFixture();
  const { threadId, childThreadId, before } = side;
  yield* endRun(childThreadId, "completed");
  yield* awaitEnded(threadId, childThreadId);
  yield* endRun(threadId, "completed");
  const sink = yield* EventSink.EventSinkV2;
  const run = before[0]!.runs[0]!;
  const nodeId = run.rootNodeId!;
  const checkpointId = CheckpointId.make("completed");
  const scopeId = CheckpointScopeId.make("root");
  const now = yield* DateTime.now;
  const source = { threadId, nodeId, runId: run.id };
  const event = { ...source, occurredAt: now, providerInstanceId: instanceId };
  yield* sink.write({
    commandId: CommandId.make("capture"),
    events: [
      {
        ...event,
        id: EventId.make("scope"),
        type: "checkpoint-scope.created",
        payload: {
          ...source,
          id: scopeId,
          parentScopeId: null,
          providerThreadId: null,
          kind: "root_run",
          ordinalWithinParent: 0,
          advancesAppRunCount: true,
          cwd: "/test/cue",
          createdAt: now,
        },
      },
      {
        ...event,
        id: EventId.make("snap"),
        type: "checkpoint.captured",
        driver,
        payload: {
          ...source,
          id: checkpointId,
          scopeId,
          parentCheckpointId: null,
          ordinalWithinScope: 1,
          appRunOrdinal: run.ordinal,
          ref: CheckpointRef.make("refs/test/snapshot"),
          status: "ready",
          files: [],
          capturedAt: now,
        },
      },
      {
        ...event,
        id: EventId.make("settled"),
        type: "run.updated",
        payload: { ...run, checkpointId, status: "completed", startedAt: now, completedAt: now },
      },
    ],
  });
  return { ...side, check: { runId: run.id, checkpointId, revision: "d".repeat(40) } };
});

it.effect(
  "holds a bot result until capture settles and releases it once if capture is abandoned",
  () =>
    Effect.gen(function* () {
      const { target, before, threadId, childThreadId, snapshot } = yield* sideFixture();
      const engine = yield* Orchestrator.OrchestratorV2;
      const outbox = yield* EffectOutboxV2;
      const runId = before[1]!.runs[0]!.id;
      const effectId = `effect:checkpoint.capture:${runId}`;
      yield* outbox.enqueue([
        {
          id: effectId,
          commandId: CommandId.make("capture-worker"),
          threadId: childThreadId,
          request: { type: "checkpoint.capture", runId, scopeId: CheckpointScopeId.make("check") },
        },
      ]);
      yield* endRun(threadId, "completed");
      yield* endRun(childThreadId, "completed");
      yield* engine.recoverDelegatedTask(childThreadId, { sourceRunId: runId });
      const [first] = yield* snapshot();
      assert.isNull(first!.subagents[0]!.result);
      assert.isTrue(yield* engine.delegatedTaskResultPending(childThreadId));
      const ids = yield* outbox.cancelUnsettled({
        threadId: childThreadId,
        effectTypes: ["checkpoint.capture"],
        reason: "Capture was cancelled",
      });
      assert.deepEqual(ids, [effectId]);
      yield* outbox.signalCancellations(ids);
      yield* awaitEnded(threadId, childThreadId);
      yield* engine.recoverDelegatedTask(childThreadId, { sourceRunId: runId });
      const [last, child] = yield* snapshot();
      assert.deepEqual(last!.runs[0]!.delegatedCompletion?.delivery?.taskIds, [target.taskId]);
      assert.isUndefined(last!.subagents[0]!.botSnapshot);
      assert.isFalse(yield* engine.delegatedTaskResultPending(childThreadId));
      assert.lengthOf(
        child!.contextTransfers.filter((t) => t.type === "subagent_result"),
        1,
      );
    }).pipe(Effect.provide(layerDefaults.pipe(Layer.provideMerge(assignmentBots)))),
);

it.effect.each(["disabled", "model", "stopped", "unchanged"])(
  "only returns a still-authorized worker report after a %s change",
  (change) =>
    Effect.gen(function* () {
      const { before, bots, scout, lead, target, threadId, childThreadId, snapshot, chats, input } =
        yield* sideFixture();
      const sink = yield* EventSink.EventSinkV2;
      const run = before[1]!.runs[0]!;
      const worker = before[1]!.thread;
      const now = yield* DateTime.now;
      const text = "Only the original assignment may see this report.";
      yield* sink.write({
        events: [
          {
            type: "turn-item.updated",
            id: EventId.make("worker-report"),
            threadId: childThreadId,
            runId: run.id,
            occurredAt: now,
            providerInstanceId: instanceId,
            payload: {
              type: "assistant_message",
              id: TurnItemId.make("worker-report"),
              threadId: childThreadId,
              runId: run.id,
              messageId: MessageId.make("report"),
              text,
              streaming: false,
              providerThreadId: run.providerThreadId,
              providerTurnId: null,
              parentItemId: null,
              nodeId: null,
              nativeItemRef: null,
              title: null,
              status: "completed",
              ordinal: yield* (yield* ProjectionStoreV2).getNextTurnItemOrdinal(childThreadId),
              startedAt: now,
              completedAt: now,
              updatedAt: now,
            },
          },
        ],
      });
      if (change === "disabled" || change === "stopped")
        yield* bots.write({ ...scout, leadId: lead.id, type: "enable", enabled: false });
      if (change === "model")
        yield* sink.write({
          events: [
            {
              type: "thread.model-selection-updated",
              id: EventId.make("changed-worker"),
              threadId: childThreadId,
              occurredAt: now,
              payload: {
                ...worker,
                modelSelection: {
                  ...worker.modelSelection,
                  options: [{ id: "reasoning", value: "high" }],
                },
                updatedAt: now,
              },
            },
          ],
        });
      yield* endRun(threadId, "completed");
      yield* endRun(childThreadId, change === "stopped" ? "interrupted" : "completed");
      yield* awaitEnded(threadId, childThreadId);
      const [parent, child] = yield* snapshot();
      const job = parent!.subagents[0]!;
      assert.equal(job.id, target.taskId);
      assert.include(JSON.stringify(child!.turnItems), text);
      if (change === "unchanged") {
        assert.equal(job.result, text);
        assert.equal(job.status, "completed");
      } else {
        assert.notInclude(JSON.stringify(parent), text);
        assert.isUndefined(job.botPause);
        assert.equal(
          (yield* Effect.flip(chats.resume({ target, pausedRunId: run.id }))).code,
          "denied",
        );
        assert.equal(job.status, "failed");
        assert.isUndefined(job.botSnapshot);
        assert.equal(job.botResultBlocked, "access");
        if (change === "disabled" || change === "stopped") {
          const { revision } = yield* bots.get(scout.id, lead.id);
          yield* bots.write({
            id: scout.id,
            revision,
            leadId: lead.id,
            type: "enable",
            enabled: true,
          });
        }
        const [thread] = yield* chats.observe(target).pipe(Stream.take(1), Stream.runCollect);
        assert.deepEqual(thread?.access, { mode: "archived", turn: null });
        assert.equal((yield* Effect.flip(chats.post(target, input))).code, "denied");
        assert.isUndefined(
          child!.contextTransfers.find((item) => item.type === "subagent_result")?.sourcePoint
            .turnItemId,
        );
      }
    }).pipe(Effect.provide(layerDefaults.pipe(Layer.provideMerge(assignmentBots)))),
);

it.effect("pins the worker checkpoint to its assignment, checkout and source revision", () =>
  Effect.gen(function* () {
    const { snapshot, target } = yield* finishAssignment();
    const [parent, worker] = yield* snapshot();
    const task = parent!.subagents[0]!;
    const child = { ...worker!.thread, worktreePath: "/test/scout" };
    const point = {
      ...parent!.checkpoints[0]!,
      threadId: child.id,
      runId: worker!.runs[0]!.id,
    };
    const scope = {
      ...parent!.checkpointScopes.find((s) => s.id === point.scopeId)!,
      threadId: child.id,
      cwd: child.worktreePath,
    };
    const run = { ...worker!.runs[0]!, checkpointId: point.id };
    const revision = "e".repeat(40);
    const sourceRevision = target.assignment.sourceRevision;
    const store = {
      getThreadRecords: () =>
        Effect.succeed({ ...worker!, checkpoints: [point], checkpointScopes: [scope] }),
    };
    let related = true;
    const git = {
      resolveCommit: ({ cwd, revision: ref }: { cwd: string; revision: string }) => {
        assert.equal(cwd, child.worktreePath);
        assert.equal(ref, point.ref);
        return Effect.succeed({ commitSha: revision });
      },
      execute: ({ args }: { args: readonly string[] }) => {
        assert.deepEqual(args, ["merge-base", "--is-ancestor", sourceRevision, revision]);
        return Effect.succeed({
          exitCode: ChildProcessSpawner.ExitCode(related ? 0 : 1),
          stdout: "",
          stderr: "",
          stdoutTruncated: false,
          stderrTruncated: false,
        });
      },
    };
    const read = assignmentSnapshot(store, git, task, child, run);
    assert.deepEqual(yield* read, {
      runId: run.id,
      checkpointId: point.id,
      sourceRevision,
      revision,
    });
    assert.isUndefined(
      yield* assignmentSnapshot(store, git, task, { ...child, worktreePath: "/elsewhere" }, run),
    );
    assert.isUndefined(
      yield* assignmentSnapshot(store, git, task, child, { ...run, id: target.runId }),
    );
    assert.isUndefined(
      yield* assignmentSnapshot(store, git, task, child, { ...run, checkpointId: null }),
    );
    assert.isUndefined(
      yield* assignmentSnapshot(store, git, task, child, { ...run, status: "failed" }),
    );
    related = false;
    assert.isUndefined(yield* read);
  }).pipe(Effect.provide(layerDefaults.pipe(Layer.provideMerge(assignmentBots)))),
);

it.effect("pins the finished lead checkout until either chat moves on", () =>
  Effect.gen(function* () {
    const { target, threadId, check } = yield* finishAssignment();
    const store = yield* ProjectionStoreV2;
    const git = {
      resolveCommit: (input: { cwd: string; revision: string }) => {
        assert.deepEqual(input, { cwd: "/test/cue", revision: "refs/test/snapshot" });
        return Effect.succeed({ commitSha: check.revision });
      },
    };
    assert.deepEqual(yield* AssignmentCheck.current(store, git, target), check);
    assert.isNull(
      yield* AssignmentCheck.current(store, git, { ...target, runId: RunId.make("wrong-run") }),
    );
    const sink = yield* EventSink.EventSinkV2;
    const { thread } = yield* store.getThreadRecords(target.childThreadId, []);
    const now = yield* DateTime.now;
    yield* sink.write({
      events: [
        {
          id: EventId.make("worker-model-changed"),
          threadId: thread.id,
          type: "thread.model-selection-updated",
          occurredAt: now,
          payload: {
            ...thread,
            modelSelection: {
              ...thread.modelSelection,
              options: [{ id: "reasoning", value: "high" }],
            },
            updatedAt: now,
          },
        },
      ],
    });
    assert.isNull(yield* AssignmentCheck.current(store, git, target));
    yield* sink.write({
      events: [
        {
          id: EventId.make("worker-model-restored"),
          threadId: thread.id,
          type: "thread.model-selection-updated",
          occurredAt: now,
          payload: thread,
        },
      ],
    });
    assert.deepEqual(yield* AssignmentCheck.current(store, git, target), check);
    yield* send(threadId, "another task");
    assert.isNull(yield* AssignmentCheck.current(store, git, target));
  }).pipe(Effect.provide(layerDefaults.pipe(Layer.provideMerge(assignmentBots)))),
);

it.effect(
  "starts one isolated check with the same teammate and keeps the instruction off the lead",
  () =>
    Effect.gen(function* () {
      const { target, input, threadId, check, snapshot } = yield* finishAssignment();
      const engine = yield* Orchestrator.OrchestratorV2;
      const before = yield* snapshot();
      const request: FollowUpCheck = {
        target,
        id: input.id,
        check,
        text: "Test both tracks hidden",
      };
      const command = {
        type: "bot.check.request" as const,
        commandId: CommandId.make("check"),
        parentThreadId: threadId,
        modelSelection,
        request,
      };
      for (const [index, changed] of [
        { request: { ...request, text: "What did you find?" } },
        { request: { ...request, text: "Check credentials" } },
        { request: { ...request, check: { ...check, checkpointId: CheckpointId.make("old") } } },
        { modelSelection: { ...modelSelection, model: "other" } },
      ].entries()) {
        assert.isTrue(
          yield* Effect.isFailure(
            engine.dispatch({ ...command, ...changed, commandId: CommandId.make(`bad:${index}`) }),
          ),
        );
      }
      assert.deepEqual(yield* snapshot(), before);
      yield* engine.dispatch(command);
      assert.isTrue((yield* engine.dispatch(command)).replayed);
      assert.isTrue(
        yield* Effect.isFailure(
          engine.dispatch({ ...command, commandId: CommandId.make("second") }),
        ),
      );
      const [parent, first] = yield* snapshot();
      assert.deepEqual(first, before[1]);
      assert.equal(parent!.subagents.length, 2);
      assert.deepEqual(
        parent!.subagents.find((task) => task.id === target.taskId),
        before[0]!.subagents[0],
      );
      assert.isFalse(JSON.stringify(parent).includes(request.text));
      const task = parent!.subagents.find((task) => task.id !== target.taskId)!;
      assert.equal(task.role, "test");
      assert.equal(task.status, "running");
      assert.equal(task.completionWake, "always");
      const child = yield* engine.getThreadProjection(task.childThreadId!);
      assert.equal(child.thread.runtimeMode, "approval-required");
      assert.deepEqual(child.thread.botAssignment?.member, target.assignment.member);
      assert.equal(child.thread.botAssignment?.sourceRevision, check.revision);
      assert.equal(child.thread.bot?.connectorAccess, "none");
      assert.deepEqual(child.runs[0]?.workspacePreparation, {
        type: "worktree",
        baseRef: check.revision,
        startFromOrigin: false,
      });
      assert.include(child.messages[0]!.text, request.text);
    }).pipe(Effect.provide(layerDefaults.pipe(Layer.provideMerge(assignmentBots)))),
);

it.effect(
  "rechecks the resolved commit before preparing a follow-up and deduplicates across devices",
  () =>
    Effect.gen(function* () {
      const { target, input, check, bots, history, threadId } = yield* finishAssignment();
      const engine = yield* Orchestrator.OrchestratorV2;
      const store = yield* ProjectionStoreV2;
      const prepared: ThreadId[] = [];
      const chats = AssignmentChats.make({
        history,
        bots,
        engine,
        settings: {
          getSettings: Effect.succeed(DEFAULT_SERVER_SETTINGS),
          streamChanges: Stream.empty,
        },
        generation: {},
        currentCheck: (chat) =>
          AssignmentCheck.current(
            store,
            { resolveCommit: () => Effect.succeed({ commitSha: check.revision }) },
            chat,
          ),
        launcher: {
          dispatch: engine.dispatch,
          prepareRun: ({ threadId }) =>
            Effect.sync(() => {
              prepared.push(threadId);
            }),
        },
      });
      const initial = yield* chats.observe(target).pipe(Stream.take(1), Stream.runCollect);
      assert.deepEqual(Array.from(initial)[0]!.access.check, check);
      const request = { target, id: input.id, text: "Check the silent track", check };
      const changed = yield* chats.check({
        ...request,
        id: "00000000-0000-4000-a000-000000000012",
        check: { ...check, revision: "e".repeat(40) },
      });
      assert.deepEqual(changed.reply, { type: "unavailable" });
      assert.deepEqual(prepared, []);
      const sent = yield* chats.check(request);
      const followUp = (yield* tasksOf(threadId)).find((task) => task.id !== target.taskId)!;
      assert.deepEqual(sent.reply, { type: "sent", taskId: followUp.id });
      assert.deepEqual(sent.check, check);
      assert.deepEqual(yield* chats.check(request), sent);
      assert.equal(
        (yield* chats
          .check({ ...request, id: "00000000-0000-4000-a000-000000000013" })
          .pipe(Effect.flip)).code,
        "conflict",
      );
      assert.equal(
        (yield* chats
          .post(target, { ...input, text: request.text, action: "guide" })
          .pipe(Effect.flip)).code,
        "conflict",
      );
      assert.deepEqual(prepared, [followUp.childThreadId]);
      assert.lengthOf(yield* history.recent(target), 2);
    }).pipe(Effect.provide(layerDefaults.pipe(Layer.provideMerge(assignmentBots)))),
);

it.effect(
  "checks the working copy before each new side instruction and never replays a rejected one",
  () =>
    Effect.gen(function* () {
      const { bots, history, target, childThreadId, before, input, lead, scout } =
        yield* sideFixture();
      const engine = yield* Orchestrator.OrchestratorV2;
      const runId = before[1]!.runs[0]!.id;
      const turn = { runId, providerTurnId: ProviderTurnId.make("worker") };
      yield* engine.dispatch({
        type: "thread.metadata.update",
        commandId: CommandId.make("branch"),
        threadId: childThreadId,
        worktreePath: "/test/scout",
        branch: "loopy/check",
      });
      yield* engine.dispatch({
        type: "prepared-run.release",
        commandId: CommandId.make("ready"),
        threadId: childThreadId,
        runId,
      });
      let matching = false;
      let retire = false;
      let delivered = 0;
      const chats = AssignmentChats.make({
        history,
        bots,
        engine,
        settings: {
          getSettings: Effect.succeed(DEFAULT_SERVER_SETTINGS),
          streamChanges: Stream.empty,
        },
        generation: {},
        live: {
          current: () => Effect.succeed(turn),
          progress: () => Effect.succeed(null),
          send: () =>
            Effect.sync(() => {
              delivered++;
              return { type: "sent" as const };
            }),
        },
        checkoutMatches: (path, branch, base) =>
          Effect.gen(function* () {
            assert.equal(path, "/test/scout");
            assert.equal(branch, "loopy/check");
            assert.equal(base, target.assignment.sourceRevision);
            if (retire)
              yield* bots
                .write({ ...scout, type: "enable", enabled: false, leadId: lead.id })
                .pipe(Effect.orDie);
            return matching;
          }),
      });
      const message = { ...input, action: "guide" as const, text: "Check another edge case", turn };
      const rejected = yield* chats.post(target, message);
      assert.deepEqual(rejected.reply, { type: "unavailable", reason: "checkout" });
      matching = true;
      assert.deepEqual(yield* chats.post(target, message), rejected);
      assert.equal(delivered, 0);
      const approved = { ...message, id: "8f960abb-e497-4ae4-9d13-ea9c98060b22" };
      const sent = yield* chats.post(target, approved);
      assert.deepEqual(sent.reply, { type: "sent" });
      assert.deepEqual(yield* chats.post(target, approved), sent);
      const otherDevice = { ...approved, id: "c2390b70-45af-41e8-9dfb-0d662e8ee841" };
      assert.deepEqual(yield* chats.post(target, otherDevice), sent);
      retire = true;
      const stale = chats.post(target, {
        ...message,
        id: "23f80d7c-8150-453f-b2f3-af1117d1a472",
        text: "Verify the subtitle boundary.",
      });
      assert.equal((yield* Effect.flip(stale)).code, "disabled");
      assert.equal(delivered, 1);
    }).pipe(Effect.provide(layerDefaults.pipe(Layer.provideMerge(assignmentBots)))),
);

it.effect("keeps questions private to the assignment through retries and teammate removal", () =>
  Effect.gen(function* () {
    const { chats, bots, target, lead, scout, before, snapshot, input, threadId, childThreadId } =
      yield* sideFixture();
    const initial = yield* chats.observe(target).pipe(Stream.take(1), Stream.runCollect);
    assert.deepEqual(Array.from(initial), [
      { messages: [], access: { mode: "progress", turn: null } },
    ]);
    const first = yield* chats.post(target, input);
    assert.deepEqual(first.reply, { type: "unavailable" });
    assert.deepEqual(yield* chats.post(target, input), first);
    for (const changed of [
      { childThreadId: threadId },
      { threadId: childThreadId },
      { runId: RunId.make("replacement") },
      ...[
        { lead: scout },
        { projectId: ProjectId.make("other") },
        { sourceRevision: "a".repeat(40) },
      ].map((change) => ({ assignment: { ...target.assignment, ...change } })),
    ]) {
      const wrong = { ...target, ...changed };
      assert.strictEqual((yield* chats.post(wrong, input).pipe(Effect.flip)).code, "denied");
      assert.strictEqual(
        (yield* chats.observe(wrong).pipe(Stream.runHead, Effect.flip)).code,
        "denied",
      );
    }
    const transitions = yield* chats.observe(target).pipe(
      Stream.tap(({ access }) =>
        access.mode === "progress"
          ? bots.write({ ...scout, type: "enable", enabled: false, leadId: lead.id })
          : Effect.void,
      ),
      Stream.map(({ access }) => access.mode),
      Stream.take(2),
      Stream.runCollect,
    );
    assert.deepEqual(Array.from(transitions), ["progress", "archived"]);
    assert.strictEqual((yield* chats.post(target, input).pipe(Effect.flip)).code, "disabled");
    const historyOnly = yield* chats.observe(target).pipe(Stream.take(1), Stream.runCollect);
    assert.deepEqual(Array.from(historyOnly), [
      { messages: [first], access: { mode: "archived", turn: null } },
    ]);
    assert.deepEqual(yield* snapshot(), before);
  }).pipe(Effect.provide(layerDefaults.pipe(Layer.provideMerge(assignmentBots)))),
);

it.effect(
  "records only the edited excerpt in the lead timeline without sending or starting work",
  () =>
    Effect.gen(function* () {
      const { chats, bots, history, target, lead, scout, before, snapshot, input, childThreadId } =
        yield* sideFixture();
      const share = { target, id: input.id, text: "The export should have no captions." };
      assert.equal((yield* Effect.flip(chats.share(share))).code, "denied");
      yield* history.reserve(target, input);
      assert.equal((yield* Effect.flip(chats.share(share))).code, "denied");
      yield* history.finish(target, input.id, { type: "answer", text: "My private findings" });
      yield* chats.post(target, {
        ...input,
        id: "087e9551-697c-47d2-ad83-a7a79fac8e5b",
        text: "Another private question?",
      });
      assert.equal(
        (yield* Effect.flip(
          chats.share({ ...share, target: { ...target, threadId: childThreadId } }),
        )).code,
        "denied",
      );
      const feed = yield* chats.observe(target).pipe(
        Stream.tap((data) => (data.messages[0]?.shared ? Effect.void : chats.share(share))),
        Stream.take(2),
        Stream.runCollect,
      );
      assert.deepEqual(
        Array.from(feed, (v) => v.messages.map((m) => m.shared)),
        [
          [undefined, undefined],
          [true, undefined],
        ],
      );
      yield* chats.share(share);
      assert.equal(
        (yield* Effect.flip(chats.share({ ...share, text: "Conflicting edit" }))).code,
        "conflict",
      );
      const [leadAfter, workerAfter] = yield* snapshot();
      const notes = leadAfter!.turnItems.filter(
        (item) => item.type === "system_notice" && item.sideShare,
      );
      assert.lengthOf(notes, 1);
      assert.deepInclude(notes[0]!, {
        runId: target.runId,
        level: "info",
        message: share.text,
        sideShare: { leadId: lead.id, taskId: target.taskId, edited: true, name: "Scout" },
      });
      for (const text of [
        input.text,
        "My private findings",
        "Another private question?",
        "Conflicting edit",
      ])
        assert.notInclude(JSON.stringify(leadAfter), text);
      assert.deepEqual(leadAfter!.messages, before[0]!.messages);
      assert.deepEqual(leadAfter!.runs, before[0]!.runs);
      assert.deepEqual(leadAfter!.subagents, before[0]!.subagents);
      assert.deepEqual(workerAfter, before[1]);
      yield* bots.write({ ...scout, type: "enable", enabled: false, leadId: lead.id });
      assert.equal((yield* Effect.flip(chats.share(share))).code, "disabled");
    }).pipe(Effect.provide(layerDefaults.pipe(Layer.provideMerge(assignmentBots)))),
);

it.effect.each(["direct", "queued"] as const)(
  "rotates the coding session once before the %s turn without replacing private workers",
  (mode) =>
    Effect.gen(function* () {
      const { before, threadId, target, snapshot, history, input } = yield* sideFixture();
      const engine = yield* Orchestrator.OrchestratorV2;
      const sink = yield* EventSink.EventSinkV2;
      const initial = before[0]!;
      const run = initial.runs[0]!;
      assert.equal(run.botSession?.leadId, target.assignment.lead.id);
      yield* history.reserve(target, input);
      yield* history.finish(target, input.id, { type: "answer", text: "Private answer." });
      if (mode === "queued")
        yield* followUp(threadId, threadId, "queued", {
          createdBy: "user",
          creationSource: "web",
          dispatchMode: { type: "queue_after_active" },
        });
      const testTime = yield* DateTime.now;
      yield* sink.write({
        events: [
          {
            id: EventId.make("test-on-lead"),
            type: "turn-item.updated",
            threadId,
            runId: run.id,
            occurredAt: testTime,
            providerInstanceId: instanceId,
            payload: {
              type: "command_execution",
              id: TurnItemId.make("test-on-lead"),
              threadId,
              runId: run.id,
              providerThreadId: run.providerThreadId,
              providerTurnId: null,
              parentItemId: null,
              nodeId: null,
              nativeItemRef: null,
              title: null,
              ordinal: yield* (yield* ProjectionStoreV2).getNextTurnItemOrdinal(threadId),
              status: "completed",
              startedAt: testTime,
              completedAt: testTime,
              updatedAt: testTime,
              input: "pytest private_path",
              output: "private stdout\n9 passed in 0.1s",
              exitCode: 0,
            },
          },
        ],
      });
      const stream = engine.streamStoredEventsFrom({ threadId, afterSequence: 0 });
      const fillSession = Effect.fnUntraced(function* (run: OrchestrationV2Run) {
        const lead = (yield* snapshot())[0]!;
        const provider = lead.providerThreads.find((row) => row.id === run.providerThreadId)!;
        const now = yield* DateTime.now;
        yield* sink.write({
          events: [
            {
              id: EventId.make("usage:" + run.id),
              type: "provider-thread.updated",
              threadId,
              occurredAt: now,
              providerInstanceId: instanceId,
              payload: {
                ...provider,
                contextUsage: { usedTokens: 31_000, maxTokens: 32_000 },
                updatedAt: now,
              },
            },
            {
              id: EventId.make("end:" + run.id),
              type: "run.updated",
              threadId,
              occurredAt: now,
              runId: run.id,
              providerInstanceId: instanceId,
              payload: { ...run, status: "completed", startedAt: now, completedAt: now },
            },
          ],
        });
        yield* stream.pipe(
          Stream.filter(
            ({ event }) =>
              event.type === "turn-item.updated" &&
              event.payload.type === "system_notice" &&
              event.payload.runId === run.id &&
              !!event.payload.botHandoff,
          ),
          Stream.runHead,
        );
      });
      yield* fillSession(run);
      if (mode === "direct") yield* send(threadId, "Next");
      else
        yield* stream.pipe(
          Stream.filter(
            ({ event }) =>
              event.type === "run.updated" &&
              event.payload.status === "starting" &&
              event.runId !== run.id,
          ),
          Stream.runHead,
        );
      const [lead, child] = yield* snapshot();
      const notices = lead!.turnItems.filter(
        (item) => item.type === "system_notice" && item.botHandoff,
      );
      assert.lengthOf(notices, 1);
      const notice = notices[0]!;
      const handoff = notice.type === "system_notice" ? notice.botHandoff : undefined;
      assert.equal(handoff?.goal, "start");
      assert.deepEqual(handoff?.testReport, { runner: "pytest", tests: 9 });
      assert.notInclude(JSON.stringify(handoff), "private stdout");
      assert.notInclude(JSON.stringify(handoff), "private_path");
      assert.equal(handoff?.jobs[0]?.id, target.taskId);
      assert.equal(handoff?.jobs[0]?.state, "working");
      assert.notInclude(JSON.stringify(handoff), input.text);
      assert.notInclude(JSON.stringify(handoff), "Private answer.");
      const next = lead!.runs.at(-1)!;
      assert.isTrue(next.freshContext);
      assert.equal(next.botSession?.handoffId, notice.id);
      assert.notEqual(next.providerThreadId, run.providerThreadId);
      assert.deepEqual(child, before[1]);

      yield* fillSession(next);
      yield* send(threadId, "Keep the original timestamps.");
      const third = (yield* snapshot())[0]!.runs.at(-1)!;
      yield* fillSession(third);
      const [continued, worker] = yield* snapshot();
      const switches = continued!.turnItems.flatMap((item) =>
        item.type === "system_notice" && item.botHandoff ? [item.botHandoff] : [],
      );
      assert.lengthOf(switches, 3);
      assert.isUndefined(switches[1]?.testReport);
      assert.isUndefined(switches[2]?.testReport);
      assert.equal(switches[2]?.goal, "start");
      assert.equal(
        switches[2]?.request,
        (mode === "direct" ? "Next" : "queued") + "\nKeep the original timestamps.",
      );
      assert.deepEqual(switches[2]?.jobs, handoff?.jobs);
      assert.notInclude(JSON.stringify(switches), "Private answer.");
      assert.notInclude(JSON.stringify(switches), input.text);
      assert.deepEqual(worker, before[1]);
    }).pipe(Effect.provide(layerDefaults.pipe(Layer.provideMerge(assignmentBots)))),
);

it.effect(
  "previews the coding session without changing it and saves the reviewed handoff once",
  () =>
    Effect.gen(function* () {
      const { before, threadId, snapshot, target, lead, scout, childThreadId } =
        yield* sideFixture();
      const { botSession } = yield* Orchestrator.OrchestratorV2;
      const request = {
        threadId,
        leadId: lead.id,
        sourceRunId: target.runId,
        projectId: target.assignment.projectId,
        branch: before[0]!.thread.branch,
      };
      const text = "Preserve caption timing.\nCheck the same frame.";
      assert.equal((yield* Effect.flip(botSession({ ...request, text }))).code, "conflict");
      yield* endRun(threadId, "completed");
      const settled = yield* snapshot();
      const draft = yield* botSession(request);
      assert.isFalse(draft.recorded);
      assert.equal(draft.brief.goal, "start");
      for (const change of [
        { leadId: scout.id },
        { threadId: childThreadId },
        { projectId: ProjectId.make("other") },
        { branch: "unexpected" },
        { sourceRunId: RunId.make("earlier") },
      ]) {
        const stale = botSession({ ...request, text, ...change });
        assert.equal((yield* Effect.flip(stale)).code, "conflict");
      }
      assert.deepEqual(yield* snapshot(), settled);
      const changes = yield* Effect.all(
        [botSession({ ...request, text }), botSession({ ...request, text })],
        { concurrency: 2 },
      );
      assert.deepEqual(changes[0], changes[1]);
      const { brief, recorded } = changes[0];
      assert.isTrue(recorded);
      assert.equal(brief.method, "manual");
      assert.equal(brief.goal, text);
      assert.equal(brief.jobs[0]?.id, target.taskId);
      assert.isUndefined(brief.request);
      assert.isUndefined(brief.result);
      assert.deepEqual(yield* botSession(request), changes[0]);
      assert.equal(
        (yield* Effect.flip(botSession({ ...request, text: "Replace it" }))).code,
        "conflict",
      );
      const [leadChat, child] = yield* snapshot();
      assert.deepEqual(leadChat!.runs, settled[0]!.runs);
      assert.deepEqual(child, before[1]);
      const dividers = leadChat!.turnItems.filter(
        (item) => item.type === "system_notice" && item.botHandoff,
      );
      assert.lengthOf(dividers, 1);
      yield* send(threadId, "Now test it.");
      const run = (yield* snapshot())[0]!.runs.at(-1)!;
      assert.isTrue(run.freshContext);
      assert.equal(run.botSession?.handoffId, dividers[0]!.id);
      assert.equal((yield* Effect.flip(botSession(request))).code, "conflict");
    }).pipe(Effect.provide(layerDefaults.pipe(Layer.provideMerge(assignmentBots)))),
);

it.effect("rechecks a disabled coding lead when saving a coding session", () =>
  Effect.gen(function* () {
    const { bots, lead, threadId, snapshot, target } = yield* sideFixture();
    const { botSession } = yield* Orchestrator.OrchestratorV2;
    yield* endRun(threadId, "completed");
    const before = yield* snapshot();
    const request = {
      leadId: lead.id,
      threadId,
      sourceRunId: target.runId,
      branch: before[0]!.thread.branch,
      projectId: target.assignment.projectId,
    };
    yield* botSession(request);
    yield* bots.write({ ...lead, type: "enable", enabled: false });
    assert.equal((yield* Effect.flip(botSession({ ...request, text: "Stale" }))).code, "disabled");
    assert.deepEqual(yield* snapshot(), before);
  }).pipe(Effect.provide(layerDefaults.pipe(Layer.provideMerge(assignmentBots)))),
);

it.effect("reviews a repeated coding workflow before using it on the next request", () =>
  Effect.gen(function* () {
    const bots = yield* Bots.BotService;
    const engine = yield* Orchestrator.OrchestratorV2;
    const sink = yield* EventSink.EventSinkV2;
    const lead = yield* bots.write({
      type: "create",
      profile: {
        name: "Bolt",
        avatar: "Bolt",
        enabled: true,
        soul: "Lead.",
        kind: "coding",
        memoryMode: "ask",
        grants: [],
        modelSelection: null,
      },
    });
    const projectId = ProjectId.make("project:delegation-limits");
    const start = Effect.fnUntraced(function* (name: string) {
      const threadId = yield* startParent(name, undefined, { ...lead, projectId, home: false });
      const { thread, runs } = yield* engine.getThreadProjection(threadId);
      const run = runs[0]!;
      const input = yield* bots.prepareTurn({
        thread,
        runId: run.id,
        query: "Update the banner",
        driver: "codex",
      });
      return { threadId, run, input };
    });
    for (const name of ["title", "caption", "footer"]) {
      const { threadId, run } = yield* start(name);
      const now = yield* DateTime.now;
      const common = { threadId, runId: run.id };
      const event = { ...common, occurredAt: now, providerInstanceId: instanceId };
      const item = {
        ...common,
        nodeId: null,
        providerThreadId: run.providerThreadId,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        status: "completed" as const,
        title: null,
        startedAt: now,
        completedAt: now,
        updatedAt: now,
      };
      yield* sink.write({
        events: [
          {
            ...event,
            id: EventId.make("edit:" + name),
            type: "turn-item.updated",
            payload: {
              ...item,
              id: TurnItemId.make("patch:" + name),
              type: "file_change",
              fileName: "view.tsx",
              ordinal: 2,
            },
          },
          {
            ...event,
            id: EventId.make("test:" + name),
            type: "turn-item.updated",
            payload: {
              ...item,
              id: TurnItemId.make("pass:" + name),
              type: "command_execution",
              input: "vp test run view",
              ordinal: 3,
              exitCode: 0,
              output: "Tests 4 passed (4)\nStart at 12:00:00\nDuration 1.2s",
            },
          },
          {
            ...event,
            id: EventId.make("end:" + name),
            type: "run.updated",
            payload: { ...run, status: "completed", startedAt: now, completedAt: now },
          },
        ],
      });
    }
    yield* bots.subscribe.pipe(
      Stream.filter((directory) => directory.bots.some((b) => b.pending === 1)),
      Stream.runHead,
    );
    const { notes, revision } = yield* bots.get(lead.id);
    const note = notes[0]!;
    assert.equal(note.procedure?.runner, "Vitest");
    assert.notInclude((yield* start("pending")).input, note.text);
    const text = "Check changed components with Vitest, then inspect the layout.";
    yield* bots.write({
      type: "memory",
      id: lead.id,
      revision,
      change: { action: "remember", version: note.version, text, sourceThreadId: null, projectId },
    });
    assert.include((yield* start("approved")).input, text);
  }).pipe(Effect.provide(layerDefaults.pipe(Layer.provideMerge(assignmentBots)))),
);
