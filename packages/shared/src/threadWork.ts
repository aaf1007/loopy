import type {
  OrchestrationV2ThreadShell,
  ThreadPullRequestLink,
  OrchestrationV2RunStatus,
  RunId,
} from "@t3tools/contracts";
import { backgroundWorkHoldsCompletion } from "./orchestrationV2PendingBackgroundWork.ts";

/** The Work view's groups, in the order it shows them. */
export const WORK_GROUPS = [
  "needs-you",
  "working",
  "failed",
  "ready-to-merge",
  "ready-for-review",
  "done",
] as const;
export type WorkGroup = (typeof WORK_GROUPS)[number];

type WorkThreadInput = Pick<
  OrchestrationV2ThreadShell,
  | "interactionMode"
  | "lineage"
  | "settledOverride"
  | "pendingGuestMessageCount"
  | "hasActionableProposedPlan"
  | "pendingBackgroundTasks"
> & {
  readonly pullRequests: ReadonlyArray<ThreadPullRequestLink>;
  readonly hasPendingApprovals: boolean;
  readonly hasPendingUserInput: boolean;
  readonly pendingSubagentRequest?: "approval" | "user_input" | null;
  readonly latestRun: { readonly status: OrchestrationV2RunStatus; readonly runId: RunId } | null;
  readonly runtime: {
    readonly status: OrchestrationV2ThreadShell["status"];
    readonly activeRunId: RunId | null;
    readonly lastErrorClass?: OrchestrationV2ThreadShell["lastErrorClass"];
  } | null;
};

export function isActiveWorkStatus(
  status: OrchestrationV2ThreadShell["status"] | undefined,
): boolean {
  return (
    status === "preparing" ||
    status === "queued" ||
    status === "starting" ||
    status === "running" ||
    status === "waiting"
  );
}

function latestRunSettled(thread: Pick<WorkThreadInput, "latestRun" | "runtime">): boolean {
  const run = thread.latestRun;
  if (run === null || thread.runtime?.activeRunId === run.runId) return false;
  return !isActiveWorkStatus(run.status);
}

/**
 * What a thread needs, from its shell alone. A failure stays Failed until a new run or a settle,
 * unlike the sidebar, which clears it once seen. Missing review or checks data never blocks
 * Ready to merge: repositories without required reviews or CI report none.
 */
export function classifyWork(
  thread: WorkThreadInput,
  currentLink: (links: ReadonlyArray<ThreadPullRequestLink>) => ThreadPullRequestLink | null,
): WorkGroup {
  // A subagent's questions go to its coordinator, so only approvals and guests need the user.
  const subagent = thread.lineage.relationshipToParent === "subagent";
  if (thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval") {
    return "needs-you";
  }
  if (thread.hasPendingUserInput || thread.pendingSubagentRequest === "user_input") {
    return subagent ? "working" : "needs-you";
  }
  if ((thread.pendingGuestMessageCount ?? 0) > 0) return "needs-you";
  if (thread.runtime?.status === "failed" && thread.runtime.lastErrorClass === "usage_limit") {
    return "needs-you";
  }
  if (
    thread.interactionMode === "plan" &&
    thread.hasActionableProposedPlan &&
    latestRunSettled(thread)
  ) {
    return "needs-you";
  }
  // A finished run can also report idle, so only background work the agent awaits counts.
  const parked =
    thread.runtime?.status === "idle" &&
    backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? []);
  if (isActiveWorkStatus(thread.runtime?.status) || parked) {
    return "working";
  }
  if (thread.settledOverride === "settled") return "done";
  if (thread.runtime?.status === "failed" || thread.latestRun?.status === "failed") {
    return "failed";
  }

  const link = currentLink(thread.pullRequests);
  if (link === null) return "done";
  const snapshot = link.snapshot;
  // Links land before their first sync; until then the pull request counts as open.
  if (snapshot === null) return "ready-for-review";
  if (snapshot.state !== "open") return "done";
  if (snapshot.reviewDecision === "changes-requested" || snapshot.mergeability === "conflicting") {
    return "needs-you";
  }
  if (snapshot.checksState === "failing") return "failed";
  const blocked =
    snapshot.isDraft ||
    snapshot.reviewDecision === "review-required" ||
    snapshot.checksState === "pending" ||
    snapshot.rebaseRequired === true;
  return blocked ? "ready-for-review" : "ready-to-merge";
}
