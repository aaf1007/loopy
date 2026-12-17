import { isBotHome, isListedThreadLineage } from "@t3tools/contracts";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";

import { resolveThreadCurrentPullRequestLink } from "../threadPullRequests.ts";
import { threadRuntimeIsActive, type EnvironmentThreadShell } from "./models.ts";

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

/** How many Done threads the Work view shows before "Show more", and how many each press adds. */
export const WORK_DONE_PAGE_SIZE = 20;

type WorkThreadInput = Pick<
  EnvironmentThreadShell,
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "pendingGuestMessageCount"
  | "interactionMode"
  | "hasActionableProposedPlan"
  | "latestRun"
  | "runtime"
  | "pendingBackgroundTasks"
  | "lineage"
  | "settledOverride"
  | "pullRequests"
>;

/**
 * Threads the Work view lists: listed threads and their subagents, never side chats, steps, or a
 * bot's Home.
 */
export function isWorkThread(
  thread: Pick<EnvironmentThreadShell, "lineage" | "archivedAt" | "deletedAt" | "bot">,
): boolean {
  if (thread.archivedAt !== null || thread.deletedAt !== null || isBotHome(thread)) return false;
  return (
    isListedThreadLineage(thread.lineage) || thread.lineage.relationshipToParent === "subagent"
  );
}

function latestRunSettled(thread: Pick<EnvironmentThreadShell, "latestRun" | "runtime">): boolean {
  const run = thread.latestRun;
  if (run === null || thread.runtime?.activeRunId === run.runId) return false;
  return !["preparing", "queued", "starting", "running", "waiting"].includes(run.status);
}

/**
 * What a thread needs, from its shell alone. A failure stays Failed until a new run or a settle,
 * unlike the sidebar, which clears it once seen. Missing review or checks data never blocks
 * Ready to merge: repositories without required reviews or CI report none.
 */
export function resolveThreadWorkGroup(thread: WorkThreadInput): WorkGroup {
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
    backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks);
  if (threadRuntimeIsActive(thread.runtime) || parked) {
    return "working";
  }
  if (thread.settledOverride === "settled") return "done";
  if (thread.runtime?.status === "failed" || thread.latestRun?.status === "failed") {
    return "failed";
  }

  const link = resolveThreadCurrentPullRequestLink(thread.pullRequests);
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

/** Work threads by group, most recently updated first. Every group is present, maybe empty. */
export function groupWorkThreads<
  T extends WorkThreadInput &
    Pick<EnvironmentThreadShell, "archivedAt" | "deletedAt" | "updatedAt">,
>(threads: ReadonlyArray<T>): Record<WorkGroup, T[]> {
  const groups = Object.fromEntries(WORK_GROUPS.map((group) => [group, [] as T[]])) as Record<
    WorkGroup,
    T[]
  >;
  for (const thread of threads) {
    if (isWorkThread(thread)) groups[resolveThreadWorkGroup(thread)].push(thread);
  }
  for (const group of WORK_GROUPS) {
    groups[group].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  }
  return groups;
}
