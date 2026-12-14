import type {
  EnvironmentId,
  OrchestrationV2ThreadProjection,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";

import type { MatchedCheckout } from "./checkoutMatching.ts";
import { normalizeLocalPath, type PathNormalizationOptions } from "./paths.ts";

export interface PersistedThreadSelection {
  readonly environmentId: EnvironmentId;
  readonly checkoutKey: string;
  readonly normalizedCheckoutPath: string;
  readonly projectId: ProjectId;
  readonly threadId: ThreadId;
}

export function createPersistedThreadSelection(
  checkout: MatchedCheckout,
  threadId: ThreadId,
): PersistedThreadSelection {
  return {
    environmentId: checkout.environmentId,
    checkoutKey: checkout.checkoutKey,
    normalizedCheckoutPath: checkout.normalizedCheckoutPath,
    projectId: checkout.projectId,
    threadId,
  };
}

/**
 * Restores a previously selected thread only when the connected environment and
 * active checkout match the persisted scope exactly.
 */
export function canRestoreThreadSelection(
  saved: PersistedThreadSelection | null | undefined,
  environmentId: EnvironmentId | null,
  activeCheckout: MatchedCheckout | null,
): saved is PersistedThreadSelection {
  if (saved == null || environmentId === null || activeCheckout === null) {
    return false;
  }
  return (
    saved.environmentId === environmentId &&
    activeCheckout.environmentId === environmentId &&
    saved.checkoutKey === activeCheckout.checkoutKey &&
    saved.normalizedCheckoutPath === activeCheckout.normalizedCheckoutPath &&
    saved.projectId === activeCheckout.projectId
  );
}

/**
 * Verifies a loaded thread projection belongs to the active checkout.
 * Used when restoring or opening a thread omitted from a partial shell snapshot.
 */
export function doesProjectionMatchCheckout(
  projection: Pick<OrchestrationV2ThreadProjection, "thread">,
  activeCheckout: MatchedCheckout,
  pathOptions: PathNormalizationOptions,
): boolean {
  if (projection.thread.projectId !== activeCheckout.projectId) {
    return false;
  }
  const effectivePath = projection.thread.worktreePath ?? activeCheckout.projectWorkspaceRoot;
  const normalized = normalizeLocalPath(effectivePath, pathOptions);
  return normalized !== null && normalized.key === activeCheckout.normalizedCheckoutPath;
}
