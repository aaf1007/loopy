import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { getOrphanedWorktreePathForThread } from "@t3tools/client-runtime/state/worktrees";
import { AuthSourceControlWriteScope, type VcsStatusLocalResult } from "@t3tools/contracts";
import { resolveWorktreeCleanup } from "@t3tools/shared/projectSettings";
import * as Cause from "effect/Cause";
import { msg } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { appAtomRegistry } from "../../state/atom-registry";
import { orchestrationEnvironment } from "../../state/orchestration";
import { connectedEnvironmentIdsAtom } from "../../state/presentation";
import { environmentProjects } from "../../state/projects";
import { environmentServerConfigsAtom } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { environmentThreadShells, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import { vcsEnvironment } from "../../state/vcs";
import { basename } from "../files/filePath";

const LISTED_FILES = 5;

/** Removing a worktree keeps its branch, so only uncommitted files are at risk. */
function uncommittedWarning(
  status: Pick<VcsStatusLocalResult, "hasWorkingTreeChanges" | "workingTree"> | null,
): string | null {
  if (status === null) {
    return m(
      msg("Loopy couldn't check this worktree for uncommitted changes. Deleting it may lose work."),
    );
  }
  if (!status.hasWorkingTreeChanges) return null;
  const { files } = status.workingTree;
  if (files.length === 0) {
    return m(msg("It has uncommitted changes. Deleting the worktree loses them."));
  }
  const hidden = files.length - LISTED_FILES;
  return [
    m(
      msg(
        "{count, plural, one {It has uncommitted changes in {count} file. Deleting the worktree loses them:} other {It has uncommitted changes in {count} files. Deleting the worktree loses them:}}",
        { count: files.length },
      ),
    ),
    ...files.slice(0, LISTED_FILES).map((file) => file.path),
    ...(hidden > 0 ? [m(msg("and {count} more", { count: hidden }))] : []),
  ].join("\n");
}

/**
 * Asks about the worktree a deleted thread would leave behind. Resolves to its removal, to run
 * once the thread is gone, or to null when there is none, another thread uses it, or it stays.
 */
export function useThreadWorktreeRemoval() {
  const loadWorktreeThreadIds = useAtomQueryRunner(orchestrationEnvironment.worktreeThreadIds, {
    reportFailure: false,
  });
  const refreshStatus = useAtomCommand(vcsEnvironment.refreshStatus, { reportFailure: false });
  const removeWorktree = useAtomCommand(vcsEnvironment.removeWorktree, { reportFailure: false });
  const stopSession = useAtomCommand(threadEnvironment.stopSession, { reportFailure: false });

  return async (thread: EnvironmentThreadShell): Promise<(() => Promise<void>) | null> => {
    const { environmentId } = thread;
    const config = appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId);
    const project = appAtomRegistry.get(
      environmentProjects.projectAtom({ environmentId, projectId: thread.projectId }),
    );
    if (
      !config ||
      !project ||
      isScratchProject(project, config.scratchWorkspaceRoot) ||
      // The server then removes the worktree by its own rules.
      resolveWorktreeCleanup(config.settings, thread.projectId).worktreeOnDelete ||
      !appAtomRegistry.get(connectedEnvironmentIdsAtom).includes(environmentId) ||
      !readEnvironmentScope(environmentId, AuthSourceControlWriteScope)
    ) {
      return null;
    }

    const threads = appAtomRegistry
      .get(environmentThreadShells.threadShellsAtom)
      .filter((candidate) => candidate.environmentId === environmentId);
    // Side chats are deleted with their thread and share its worktree.
    const sideChatIds = new Set(
      threads
        .filter(({ lineage }) => lineage.sideChat === true && lineage.parentThreadId === thread.id)
        .map(({ id }) => id),
    );
    const path = getOrphanedWorktreePathForThread(
      threads.filter(({ id }) => !sideChatIds.has(id)),
      thread.id,
    );
    if (path === null) return null;
    // A list without idle subagents cannot prove nobody else uses the worktree, so the server's
    // decides. A failed read keeps the worktree.
    if (config.shellThreadFamilies === true) {
      const occupants = await loadWorktreeThreadIds({
        environmentId,
        input: { worktreePath: path },
      });
      if (
        occupants._tag !== "Success" ||
        occupants.value.threadIds.some((id) => id !== thread.id && !sideChatIds.has(id))
      ) {
        return null;
      }
    }

    const status = await refreshStatus({ environmentId, input: { cwd: path, localOnly: true } });
    const warning = uncommittedWarning(status._tag === "Success" ? status.value : null);
    const confirmed = await new Promise<boolean>((resolve) =>
      Dialog.confirm({
        title: m(msg("Delete the worktree too?")),
        message: [
          m(msg("No other thread uses “{name}”.", { name: basename(path) })),
          ...(warning === null ? [] : [warning]),
        ].join("\n\n"),
        cancelText: m(msg("Keep worktree")),
        confirmText: m(msg("Delete worktree")),
        destructive: true,
        onConfirm: () => resolve(true),
        onCancel: () => resolve(false),
      }),
    );
    if (!confirmed) return null;
    // An agent still working would lose its checkout under it.
    if (thread.runtime !== null) {
      await stopSession({ environmentId, input: { threadId: thread.id } });
    }

    return async () => {
      const result = await removeWorktree({
        environmentId,
        input: { cwd: project.workspaceRoot, path, force: true },
      });
      if (result._tag === "Success") return;
      Dialog.alert(
        m(msg("Failed to delete worktree")),
        m(
          msg("Could not remove {path}. {message}", {
            path: basename(path),
            message:
              thrownErrorMessage(Cause.squash(result.cause), m) ?? m(msg("An error occurred.")),
          }),
        ),
      );
    };
  };
}
