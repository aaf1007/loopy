import type { TaskFolder, VcsStatusResult } from "@t3tools/contracts";

export type RepositorySetupAction = "initialize" | "publish";

/** What a folder still needs before it can push: a Git repository, then a host. */
export function repositorySetupAction(input: {
  readonly gitStatus: Pick<VcsStatusResult, "isRepo" | "hasPrimaryRemote"> | null;
  readonly canWriteSourceControl: boolean;
  /** Null for a tracked repository opened from the thread, which always has its own Git actions. */
  readonly threadFolder: {
    /** Unknown until the project and server config load. */
    readonly isScratch: boolean | null;
    readonly tracksRepositories: boolean;
    readonly worktreePath: string | null;
    readonly taskFolder: Pick<TaskFolder, "projectIsWorktree"> | null;
  } | null;
}): RepositorySetupAction | null {
  const { gitStatus, threadFolder } = input;
  if (gitStatus === null) return null;
  if (threadFolder !== null) {
    // A No project thread's folder sits inside the shared scratch root, so it must never get Git.
    if (threadFolder.isScratch !== false) return null;
    // A task folder's plain project directory can sit inside someone else's repository.
    if (threadFolder.taskFolder?.projectIsWorktree === false) return null;
    // A plain folder that holds repositories is not asked to become one itself.
    if (
      !gitStatus.isRepo &&
      (threadFolder.tracksRepositories || threadFolder.worktreePath !== null)
    ) {
      return null;
    }
  }
  if (!gitStatus.isRepo) return "initialize";
  return input.canWriteSourceControl && !gitStatus.hasPrimaryRemote ? "publish" : null;
}
