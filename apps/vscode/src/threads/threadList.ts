import { t } from "../strings";
import {
  isListedThreadLineage,
  isProviderNativeSubagentThread,
  type EnvironmentId,
  type OrchestrationV2ShellSnapshot,
  type OrchestrationV2ThreadShell,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import {
  presentThreadShell,
  scopeProject,
  threadRuntimeIsActive,
  type EnvironmentProject,
  type EnvironmentThreadShell,
  type PendingSubagentRequest,
} from "@t3tools/client-runtime/state/models";
import {
  resolveThreadActivityTimestamp,
  sortThreads,
} from "@t3tools/client-runtime/state/thread-sort";

import type { MatchedCheckout } from "./checkoutMatching.ts";
import { normalizeLocalPath, type PathNormalizationOptions } from "./paths.ts";

export type WorkspaceThreadStatus =
  | "running"
  | "queued"
  | "waiting-approval"
  | "waiting-input"
  | "failed"
  | "interrupted"
  | "completed"
  | "idle";

export interface WorkspaceThreadSummary {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly status: WorkspaceThreadStatus;
  readonly isActive: boolean;
  readonly hasPendingApprovals: boolean;
  readonly hasPendingUserInput: boolean;
  readonly branch: string | null;
  readonly worktreePath: string | null;
  readonly activityAt: string | null;
  readonly updatedAt: string;
  readonly latestMessagePreview: string | null;
  readonly lastError: string | null;
}

const MAX_PREVIEW_CHARS = 140;

function formatPreview(text: string | null | undefined): string | null {
  if (!text) return null;
  const collapsed = text.replace(/\s+/g, " ").trim();
  if (collapsed.length === 0) return null;
  return collapsed.length <= MAX_PREVIEW_CHARS
    ? collapsed
    : `${collapsed.slice(0, MAX_PREVIEW_CHARS - 1).trimEnd()}…`;
}

function isLiveChildRun(
  thread: Pick<OrchestrationV2ThreadShell, "activityRunStatus" | "status">,
): boolean {
  return thread.activityRunStatus !== undefined
    ? thread.activityRunStatus !== null
    : thread.status === "preparing" ||
        thread.status === "starting" ||
        thread.status === "running" ||
        thread.status === "waiting";
}

function derivePendingSubagentRequests(
  threads: ReadonlyArray<OrchestrationV2ThreadShell>,
): ReadonlyMap<ThreadId, PendingSubagentRequest> {
  const byId = new Map(threads.map((thread) => [thread.id, thread] as const));
  const result = new Map<ThreadId, PendingSubagentRequest>();

  for (const child of threads) {
    const requestKind = child.pendingRuntimeRequest?.kind;
    if (requestKind === undefined || requestKind === "auth_refresh") continue;

    if (child.lineage.sideChat === true) {
      const parentId = child.lineage.parentThreadId;
      if (parentId !== null && result.get(parentId) !== "approval") {
        result.set(parentId, requestKind === "user_input" ? "user_input" : "approval");
      }
      continue;
    }

    if (
      child.lineage.relationshipToParent !== "subagent" ||
      isProviderNativeSubagentThread(child) ||
      !isLiveChildRun(child)
    ) {
      continue;
    }

    // Coordinator handles regular subagent questions; only approvals and user-only prompts roll up.
    const rollsUp = requestKind !== "user_input" || child.pendingRuntimeRequest?.userOnly === true;
    if (!rollsUp) continue;
    const rolled: PendingSubagentRequest = requestKind === "user_input" ? "user_input" : "approval";

    let parentId = child.lineage.parentThreadId;
    const visited = new Set<ThreadId>([child.id]);
    while (parentId !== null && !visited.has(parentId)) {
      visited.add(parentId);
      if (result.get(parentId) !== "approval") {
        result.set(parentId, rolled);
      }
      const parent = byId.get(parentId);
      parentId =
        parent?.lineage.relationshipToParent === "subagent" || parent?.lineage.sideChat === true
          ? parent.lineage.parentThreadId
          : null;
    }
  }

  return result;
}

export function scopeShellSnapshot(
  environmentId: EnvironmentId,
  snapshot: OrchestrationV2ShellSnapshot,
): {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
} {
  const subagentRequests = derivePendingSubagentRequests(snapshot.threads);
  return {
    projects: snapshot.projects.map((project) => scopeProject(environmentId, project)),
    threads: snapshot.threads.map((thread) =>
      presentThreadShell(environmentId, thread, subagentRequests.get(thread.id) ?? null),
    ),
  };
}

export function deriveWorkspaceThreadStatus(
  thread: Pick<
    EnvironmentThreadShell,
    | "hasPendingApprovals"
    | "hasPendingUserInput"
    | "pendingSubagentRequest"
    | "runtime"
    | "latestRun"
    | "pendingBackgroundTasks"
  >,
): WorkspaceThreadStatus {
  if (thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval") {
    return "waiting-approval";
  }
  if (thread.hasPendingUserInput || thread.pendingSubagentRequest === "user_input") {
    return "waiting-input";
  }
  if (thread.runtime?.status === "queued") {
    return "queued";
  }
  const holdingBackgroundWork =
    thread.runtime?.status === "idle" &&
    backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks);
  if (threadRuntimeIsActive(thread.runtime) || holdingBackgroundWork) {
    return "running";
  }
  if (thread.runtime?.status === "failed" || thread.latestRun?.status === "failed") {
    return "failed";
  }
  if (thread.runtime?.status === "interrupted" || thread.latestRun?.status === "interrupted") {
    return "interrupted";
  }
  if (thread.latestRun?.status === "completed") {
    return "completed";
  }
  return "idle";
}

export function presentWorkspaceThreadSummary(
  thread: EnvironmentThreadShell,
): WorkspaceThreadSummary {
  const status = deriveWorkspaceThreadStatus(thread);
  const title = thread.title.trim() || t("Untitled thread");
  const hasPendingApprovals =
    thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval";
  const hasPendingUserInput =
    thread.hasPendingUserInput || thread.pendingSubagentRequest === "user_input";

  return {
    environmentId: thread.environmentId,
    projectId: thread.projectId,
    threadId: thread.id,
    title,
    status,
    isActive:
      status === "running" ||
      status === "queued" ||
      status === "waiting-approval" ||
      status === "waiting-input",
    hasPendingApprovals,
    hasPendingUserInput,
    branch: thread.branch,
    worktreePath: thread.worktreePath,
    activityAt: resolveThreadActivityTimestamp(thread),
    updatedAt: thread.updatedAt,
    latestMessagePreview: formatPreview(thread.source.latestVisibleMessage?.text),
    lastError: thread.runtime?.lastError ?? null,
  };
}

/**
 * Returns the active, listed threads belonging exclusively to `activeCheckout`,
 * ordered by recent activity using Loopy's shared thread sort.
 */
export function deriveCheckoutThreads(input: {
  readonly activeCheckout: MatchedCheckout;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly pathOptions: PathNormalizationOptions;
}): ReadonlyArray<WorkspaceThreadSummary> {
  const { activeCheckout, threads, pathOptions } = input;
  const matching: EnvironmentThreadShell[] = [];

  for (const thread of threads) {
    if (thread.environmentId !== activeCheckout.environmentId) continue;
    if (thread.projectId !== activeCheckout.projectId) continue;
    if (thread.archivedAt !== null || thread.deletedAt !== null) continue;
    if (!isListedThreadLineage(thread.lineage)) continue;

    const effectivePath = thread.worktreePath ?? activeCheckout.projectWorkspaceRoot;
    const normalized = normalizeLocalPath(effectivePath, pathOptions);
    if (normalized === null || normalized.key !== activeCheckout.normalizedCheckoutPath) {
      continue;
    }
    matching.push(thread);
  }

  return sortThreads(matching, "updated_at").map(presentWorkspaceThreadSummary);
}
