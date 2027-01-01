import {
  AssignmentSnapshot,
  type OrchestrationV2AppThread,
  type OrchestrationV2Run,
  type OrchestrationV2Subagent,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { ProjectionStoreV2Shape } from "../orchestration-v2/ProjectionStore.ts";
import type { GitVcsDriver } from "../vcs/GitVcsDriver.ts";
import { matchesAssignedRun } from "./AssignmentCheck.ts";

const isSnapshot = Schema.is(AssignmentSnapshot);

// A worker may leave uncommitted edits or keep working after delivery. Pin the
// captured Git object so the lead never has to read a moving branch or folder.
export const assignmentSnapshot = Effect.fn("AssignmentSnapshot.read")(
  function* (
    store: Pick<ProjectionStoreV2Shape, "getThreadRecords">,
    git: Pick<GitVcsDriver["Service"], "resolveCommit" | "execute">,
    task: OrchestrationV2Subagent,
    child: OrchestrationV2AppThread,
    run: OrchestrationV2Run,
  ) {
    const cwd = child.worktreePath;
    const assigned =
      run.delegatedTaskId ??
      (child.forkedFrom?.type === "node" ? child.forkedFrom.nodeId : undefined);
    if (
      !cwd ||
      child.deletedAt ||
      child.archivedAt ||
      child.lineage.parentThreadId !== task.threadId ||
      child.lineage.relationshipToParent !== "subagent" ||
      !task.botAssignment ||
      assigned !== task.id ||
      task.origin !== "app_owned" ||
      task.remoteChild ||
      run.status !== "completed" ||
      !run.checkpointId ||
      !matchesAssignedRun(task, child, run)
    )
      return;

    const { checkpoints, checkpointScopes } = yield* store.getThreadRecords(
      child.id,
      ["checkpoints", "checkpointScopes"],
      { checkpointRunIds: [run.id] },
    );
    const point = checkpoints.find((item) => item.id === run.checkpointId);
    const scope = checkpointScopes.find((item) => item.id === point?.scopeId);
    if (
      !point ||
      point.runId !== run.id ||
      point.status !== "ready" ||
      point.threadId !== child.id ||
      point.appRunOrdinal !== run.ordinal ||
      scope?.kind !== "root_run" ||
      scope.cwd !== cwd ||
      scope.threadId !== child.id
    )
      return;
    const { commitSha: revision } = yield* git.resolveCommit({ cwd, revision: point.ref });
    const snapshot = {
      runId: run.id,
      checkpointId: point.id,
      sourceRevision: task.botAssignment.sourceRevision,
      revision,
    };
    if (!isSnapshot(snapshot)) return;
    const ancestry = yield* git.execute({
      operation: "AssignmentSnapshot.verify",
      cwd,
      args: ["merge-base", "--is-ancestor", snapshot.sourceRevision, revision],
      allowNonZeroExit: true,
    });
    if (ancestry.exitCode === 0) return snapshot;
  },
  Effect.timeout("5 seconds"),
  Effect.orElseSucceed(() => undefined),
);
