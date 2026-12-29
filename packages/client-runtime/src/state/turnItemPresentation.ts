import {
  ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE,
  type OrchestrationV2Run,
  type OrchestrationV2TurnItem,
  type RuntimeRequestId,
  type RunId,
} from "@t3tools/contracts";

import type { EnvironmentThreadShell, ThreadStructureTurnItem } from "./models.ts";
import type { PendingThreadRequests } from "./threadRequests.ts";

const WORKSPACE_PREPARATION_INPUT = "Preparing workspace";

export function turnItemIsWorkspacePreparation(item: OrchestrationV2TurnItem): boolean {
  return (
    (item.type === "command_execution" && item.input === WORKSPACE_PREPARATION_INPUT) ||
    (item.type === "error" &&
      item.status === "cancelled" &&
      item.failure.code === ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE)
  );
}

export function workspacePreparationRetryRunIds(
  runs: ReadonlyArray<Pick<OrchestrationV2Run, "id" | "status" | "workspacePreparation">>,
  items: ReadonlyArray<ThreadStructureTurnItem>,
): ReadonlySet<OrchestrationV2Run["id"]> {
  const failedRuns = new Set(
    runs.flatMap((run) =>
      run.status === "failed" && run.workspacePreparation !== undefined ? [run.id] : [],
    ),
  );
  const retryable = new Set<OrchestrationV2Run["id"]>();
  if (failedRuns.size === 0) return retryable;
  for (const item of items) {
    if (
      item.type === "error" &&
      item.status === "failed" &&
      item.failure.code === ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE &&
      item.runId !== null &&
      failedRuns.has(item.runId)
    )
      retryable.add(item.runId);
  }
  return retryable;
}

export type BotProjectThreadStatus =
  | "unavailable"
  | "starting"
  | "working"
  | "needs_answer"
  | "needs_approval"
  | "failed"
  | "stopped"
  | "done"
  | "idle";

/** What a bot's Home card says about a project thread it launched. Questions come first. */
export function botProjectThreadStatus(
  shell: Pick<
    EnvironmentThreadShell,
    "runtime" | "hasPendingApprovals" | "hasPendingUserInput" | "deletedAt"
  > | null,
): BotProjectThreadStatus {
  if (shell === null || shell.deletedAt !== null) return "unavailable";
  if (shell.hasPendingUserInput) return "needs_answer";
  if (shell.hasPendingApprovals) return "needs_approval";
  switch (shell.runtime?.status) {
    case "preparing":
    case "queued":
    case "starting":
      return "starting";
    case "running":
    case "waiting":
      return "working";
    case "failed":
      return "failed";
    case "interrupted":
    case "cancelled":
    case "rolled_back":
      return "stopped";
    case "completed":
      return "done";
    default:
      return "idle";
  }
}

export type HomeReportOutcome = "completed" | "failed";

export function botProjectThreadDetails(
  shell: EnvironmentThreadShell | null,
  launch: { readonly launchRunId: RunId | null; readonly outcome: HomeReportOutcome | undefined },
) {
  // The shell follows the newest turn. Its questions, error and pull request may belong to a later run.
  const latest = shell?.source?.latestRunId;
  const anotherRun = !!launch.launchRunId && !!latest && latest !== launch.launchRunId;
  const live = botProjectThreadStatus(shell);
  const status: BotProjectThreadStatus =
    live === "unavailable"
      ? live
      : launch.outcome
        ? launch.outcome === "completed"
          ? "done"
          : "failed"
        : anotherRun
          ? "idle"
          : live;
  const request =
    status === "needs_answer" || status === "needs_approval"
      ? shell?.source.pendingRuntimeRequest
      : null;
  return {
    status,
    anotherRun,
    error:
      !anotherRun && status === "failed" && live === "failed" ? shell?.runtime?.lastError : null,
    requestId: request && !request.userOnly ? request.id : null,
  };
}

export function botProjectRequestPreview(
  requests: PendingThreadRequests | null,
  requestId: RuntimeRequestId,
): string | null {
  return (
    requests?.userInputs.find((item) => item.requestId === requestId)?.questions[0]?.question ??
    requests?.approvals.find((item) => item.requestId === requestId)?.reason ??
    null
  );
}
