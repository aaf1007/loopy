import {
  assignmentChatKey,
  BotAssignment,
  CommandId,
  type FollowUpCheck,
  type ResumeAssignment,
  type OrchestrationV2AppThread,
  type OrchestrationV2Run,
  type OrchestrationV2Subagent,
  type ModelSelection,
  type SideReply,
  type AssignmentChat,
  type AssignmentCheck,
} from "@t3tools/contracts";
import type { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import type { ThreadLaunchService } from "../orchestration-v2/ThreadLaunchService.ts";
import * as Equal from "effect/Equal";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  ProjectionStoreV2,
  type ProjectionStoreV2Shape,
} from "../orchestration-v2/ProjectionStore.ts";
import { GitVcsDriver, layer as gitLayer } from "../vcs/GitVcsDriver.ts";

const same = Schema.toEquivalence(BotAssignment);
const latest = {
  runStatuses: ["queued", "preparing", "starting", "running", "waiting"],
  includeLatestRun: true,
  runtimeRequestStatuses: ["pending"],
} as const;

type Records = Pick<ProjectionStoreV2Shape, "getThreadRecords">;

export function assignedTaskId(thread: OrchestrationV2AppThread, run: OrchestrationV2Run) {
  return (
    run.delegatedTaskId ??
    (thread.forkedFrom?.type === "node" ? thread.forkedFrom.nodeId : undefined)
  );
}

export function matchesAssignedRun(
  task: Pick<
    OrchestrationV2Subagent,
    "id" | "childThreadId" | "providerInstanceId" | "model" | "modelSelection" | "botAssignment"
  >,
  thread: OrchestrationV2AppThread,
  run: OrchestrationV2Run,
) {
  return (
    assignedTaskId(thread, run) === task.id &&
    run.threadId === thread.id &&
    thread.id === task.childThreadId &&
    !!thread.botAssignment &&
    !!task.botAssignment &&
    same(thread.botAssignment, task.botAssignment) &&
    thread.projectId === task.botAssignment.projectId &&
    thread.providerInstanceId === task.providerInstanceId &&
    run.providerInstanceId === task.providerInstanceId &&
    run.modelSelection.instanceId === task.providerInstanceId &&
    run.modelSelection.model === task.model &&
    Equal.equals(run.modelSelection, task.modelSelection) &&
    Equal.equals(run.modelSelection, thread.modelSelection)
  );
}

const assignedChild = Effect.fnUntraced(function* (
  store: Records,
  { threadId, childThreadId, taskId }: AssignmentChat,
  task: OrchestrationV2Subagent,
) {
  const { thread, runs, runtimeRequests } = yield* store.getThreadRecords(
    childThreadId,
    ["runs", "runtimeRequests"],
    latest,
  );
  const [childRun] = runs;
  if (
    !childRun ||
    runs.length !== 1 ||
    runtimeRequests.length ||
    task.id !== taskId ||
    !matchesAssignedRun(task, thread, childRun) ||
    thread.deletedAt ||
    thread.archivedAt ||
    thread.lineage.parentThreadId !== threadId ||
    thread.lineage.relationshipToParent !== "subagent" ||
    thread.creationSource === "provider"
  )
    return null;

  return { child: thread, childRun };
});

export const pausedAssignment = Effect.fn("AssignmentCheck.pausedAssignment")(function* (
  store: Records,
  { target, pausedRunId }: ResumeAssignment,
) {
  const { threadId, runId, childThreadId, taskId, assignment } = target;
  if (!assignment.member || !assignment.automatic) return null;
  const parent = yield* store.getThreadRecords(
    threadId,
    ["subagents", "runs", "nodes", "turnItems"],
    {
      runIds: [runId],
      subagentIds: [taskId],
      nodeIds: [taskId],
      turnItemNodeIds: [taskId],
      turnItemTypes: ["subagent"],
    },
  );
  const [owner] = parent.runs;
  const task = parent.subagents.find((item) => item.id === taskId);
  const pause = task?.botPause;
  if (
    !owner ||
    owner.id !== runId ||
    parent.runs.length !== 1 ||
    !["starting", "running", "waiting", "completed"].includes(owner.status) ||
    (owner.delegatedCompletion?.disposition ?? "open") !== "open" ||
    parent.thread.archivedAt ||
    parent.thread.deletedAt ||
    parent.thread.botAssignment ||
    parent.thread.bot?.leadId ||
    parent.thread.bot?.id !== assignment.lead.id ||
    parent.thread.projectId !== assignment.projectId ||
    !task ||
    !pause ||
    pause.runId !== pausedRunId ||
    task.runId !== runId ||
    task.origin !== "app_owned" ||
    task.remoteChild ||
    task.childThreadId !== childThreadId ||
    task.cancelledRunId ||
    (task.status !== "interrupted" && task.status !== "cancelled") ||
    !task.botAssignment ||
    !same(task.botAssignment, assignment)
  )
    return null;
  const current = yield* assignedChild(store, target, task);
  if (!current) return null;
  const { child, childRun } = current;
  if (
    childRun.id !== pausedRunId ||
    childRun.status !== task.status ||
    child.runtimeMode !== pause.runtimeMode ||
    child.interactionMode !== pause.interactionMode ||
    child.worktreePath !== pause.worktreePath ||
    child.branch !== pause.branch
  )
    return null;
  const preparation = childRun.workspacePreparation;
  if (
    !child.worktreePath &&
    (preparation?.type !== "worktree" ||
      preparation.startFromOrigin ||
      preparation.baseRef !== assignment.sourceRevision)
  )
    return null;
  return { parent, task, child, childRun };
});

export const completedAssignment = Effect.fn("AssignmentCheck.completedAssignment")(function* (
  store: Records,
  target: AssignmentChat,
) {
  const { threadId, runId, childThreadId, taskId, assignment } = target;
  if (!assignment.member) return null;
  const parent = yield* store.getThreadRecords(threadId, ["runs", "runtimeRequests"], latest);
  const [owner] = parent.runs;
  if (
    !owner?.rootNodeId ||
    !owner.checkpointId ||
    owner.status !== "completed" ||
    parent.runs.length !== 1 ||
    parent.runtimeRequests.length ||
    parent.thread.archivedAt ||
    parent.thread.deletedAt ||
    parent.thread.botAssignment ||
    parent.thread.bot?.leadId ||
    parent.thread.bot?.id !== assignment.lead.id ||
    parent.thread.projectId !== assignment.projectId
  )
    return null;
  const { messages, checkpoints, checkpointScopes, subagents } = yield* store.getThreadRecords(
    threadId,
    ["messages", "checkpoints", "checkpointScopes", "subagents"],
    {
      messageIds: [owner.userMessageId],
      checkpointRunIds: [owner.id],
      subagentRunIds: [owner.id, runId],
    },
  );
  const delivery = messages[0]?.delegatedCompletion;
  const task = subagents.find((item) => item.id === taskId);
  const checkpoint = checkpoints.find((item) => item.id === owner.checkpointId);
  const scope = checkpointScopes.find((item) => item.id === checkpoint?.scopeId);
  if (
    (owner.id !== runId &&
      !(delivery?.parentRunId === runId && delivery.taskIds.includes(taskId))) ||
    !checkpoint ||
    checkpoint.status !== "ready" ||
    checkpoint.appRunOrdinal !== owner.ordinal ||
    scope?.kind !== "root_run" ||
    task?.status !== "completed" ||
    task.runId !== runId ||
    task.origin !== "app_owned" ||
    task.remoteChild ||
    task.childThreadId !== childThreadId ||
    task.cancelledRunId ||
    !task.result ||
    !task.modelSelection ||
    !task.botAssignment ||
    !same(task.botAssignment, assignment) ||
    subagents.some((item) => ["idle", "pending", "running", "waiting"].includes(item.status))
  )
    return null;
  const child = yield* assignedChild(store, target, task);
  if (child?.childRun.status !== "completed") return null;
  return { owner, task, checkpoint, scope, ...child };
});

export const current = Effect.fn("AssignmentCheck.current")(
  function* (
    store: Records,
    git: Pick<GitVcsDriver["Service"], "resolveCommit">,
    target: AssignmentChat,
  ) {
    const result = yield* completedAssignment(store, target);
    if (!result) return null;
    const { owner, checkpoint, scope } = result;
    const { commitSha } = yield* git.resolveCommit({ cwd: scope.cwd, revision: checkpoint.ref });
    return {
      runId: owner.id,
      checkpointId: checkpoint.id,
      revision: commitSha,
    } satisfies AssignmentCheck;
  },
  Effect.orElseSucceed(() => null),
);

export const make = Effect.gen(function* () {
  const store = yield* ProjectionStoreV2;
  const git = yield* GitVcsDriver.pipe(Effect.provide(gitLayer));
  return (target: AssignmentChat) => current(store, git, target);
});

export const checkoutMatches = Effect.gen(function* () {
  const git = yield* GitVcsDriver.pipe(Effect.provide(gitLayer));
  return Effect.fn("AssignmentCheck.checkoutMatches")(
    function* (cwd: string, branch: string, base: string) {
      const operation = "AssignmentCheck.checkoutMatches";
      const current = yield* git.execute({
        operation,
        cwd,
        args: ["symbolic-ref", "--short", "HEAD"],
      });
      if (current.stdout.trim() !== branch) return false;
      const result = yield* git.execute({
        operation,
        cwd,
        args: ["merge-base", "--is-ancestor", base, "HEAD"],
        allowNonZeroExit: true,
      });
      return result.exitCode === 0;
    },
    Effect.orElseSucceed(() => false),
  );
});

export type Launcher = Pick<ThreadManagementService["Service"], "dispatch"> &
  Pick<ThreadLaunchService["Service"], "prepareRun">;

export const launch = Effect.fn("AssignmentCheck.launch")(function* (
  launcher: Launcher,
  request: FollowUpCheck,
  modelSelection: ModelSelection,
): Effect.fn.Return<SideReply> {
  const { target, id } = request;
  const commandId = CommandId.make("check:" + assignmentChatKey(target) + ":" + id);
  const result = yield* launcher
    .dispatch({
      type: "bot.check.request",
      parentThreadId: target.threadId,
      commandId,
      request,
      modelSelection,
    })
    .pipe(Effect.option);
  if (result._tag === "None") return { type: "unavailable" };
  const events = result.value.storedEvents.map(({ event }) => event);
  const task = events.find((event) => event.type === "subagent.updated")?.payload;
  const run = events.find((event) => event.type === "run.created");
  if (
    !task?.childThreadId ||
    task.childThreadId !== run?.threadId ||
    !run.payload.workspacePreparation
  )
    return { type: "failed" };
  yield* launcher.prepareRun({ commandId, threadId: task.childThreadId, runId: run.payload.id });
  return { type: "sent", taskId: task.id };
});
