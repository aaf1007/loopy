import type { EnvironmentId, VcsRef as ContractVcsRef } from "@t3tools/contracts";

export interface VcsRefTarget {
  readonly environmentId: EnvironmentId | null;
  readonly cwd: string | null;
  readonly query?: string | null;
  /** Lists a remote branch even when a local branch of the same name exists. */
  readonly includeMatchingRemoteRefs?: boolean;
}

export type VcsRef = ContractVcsRef;
