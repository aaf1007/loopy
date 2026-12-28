import { type FixWorkItem, isBotHome, isListedThreadLineage } from "@t3tools/contracts";
import { classifyWork, WORK_GROUPS, type WorkGroup } from "@t3tools/shared/threadWork";

import { resolveThreadCurrentPullRequestLink } from "../threadPullRequests.ts";
import type { EnvironmentThreadShell } from "./models.ts";

export { WORK_GROUPS, type WorkGroup } from "@t3tools/shared/threadWork";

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
> & { readonly checkout?: FixWorkItem["status"] };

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

export function resolveCheckoutWork(thread: WorkThreadInput) {
  if (!thread.checkout || thread.settledOverride === "settled") return undefined;
  const group = classifyWork(thread, resolveThreadCurrentPullRequestLink);
  if (group === "needs-you" || group === "failed" || group === "working") return undefined;
  return thread.checkout;
}

export function resolveThreadWorkGroup(thread: WorkThreadInput): WorkGroup {
  const attention = resolveCheckoutWork(thread);
  if (attention === "checking") return "working";
  if (attention === "failed") return "failed";
  if (attention) return "needs-you";
  return classifyWork(thread, resolveThreadCurrentPullRequestLink);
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
