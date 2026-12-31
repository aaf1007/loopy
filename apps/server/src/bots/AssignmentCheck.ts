import { BotAssignment, type AssignmentChat, type AssignmentCheck } from "@t3tools/contracts";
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
  const { thread, runs, runtimeRequests } = yield* store.getThreadRecords(
    childThreadId,
    ["runs", "runtimeRequests"],
    latest,
  );
  const [childRun] = runs;
  const assigned =
    childRun?.delegatedTaskId ??
    (thread.forkedFrom?.type === "node" ? thread.forkedFrom.nodeId : undefined);
  if (
    childRun?.status !== "completed" ||
    runs.length !== 1 ||
    runtimeRequests.length ||
    assigned !== taskId ||
    childRun.providerInstanceId !== task.providerInstanceId ||
    childRun.modelSelection.model !== task.model ||
    thread.deletedAt ||
    thread.archivedAt ||
    thread.lineage.parentThreadId !== threadId ||
    thread.lineage.relationshipToParent !== "subagent" ||
    thread.creationSource === "provider" ||
    thread.projectId !== assignment.projectId ||
    !thread.botAssignment ||
    !same(thread.botAssignment, assignment)
  )
    return null;

  return { owner, task, checkpoint, scope, child: thread, childRun };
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
