import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import {
  VcsActionUnavailableError,
  type VcsActionOperation,
} from "@t3tools/client-runtime/state/vcs";
import {
  AuthSourceControlWriteScope,
  EnvironmentAuthorizationError,
  type EnvironmentId,
  type SourceControlPublishRepositoryInput,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { msg } from "gt-react-native";

import { m } from "../i18n/messages";
import { appAtomRegistry } from "./atom-registry";
import { readEnvironmentScope } from "./session";
import { sourceControlEnvironment } from "./sourceControl";
import type { GitRepositoryTarget } from "./thread-git-target";
import { useAtomCommand } from "./use-atom-command";
import { useSelectedThreadWorktree } from "./use-selected-thread-worktree";
import { useThreadSelection } from "./use-thread-selection";
import { noteRepositoryGitAction } from "./use-vcs-action-state";
import { vcsActionManager, vcsEnvironment } from "./vcs";

/**
 * Initializes or publishes the selected thread's own folder, or `repository` when given. Results
 * are returned rather than reported, so each screen can show the failure where it was started.
 */
export function useRepositorySetup(repository?: GitRepositoryTarget) {
  const init = useAtomCommand(vcsEnvironment.init, { reportFailure: false });
  const publishRepository = useAtomCommand(sourceControlEnvironment.publishRepository, {
    reportFailure: false,
  });
  const { selectedThread } = useThreadSelection();
  const { selectedThreadCwd } = useSelectedThreadWorktree();
  const cwd = repository?.cwd ?? selectedThreadCwd;

  const run = async <A, E>(
    operation: VcsActionOperation,
    label: string,
    execute: (target: {
      readonly environmentId: EnvironmentId;
      readonly cwd: string;
    }) => Promise<AtomCommandResult<A, E>>,
  ): Promise<
    AtomCommandResult<A, E | VcsActionUnavailableError | EnvironmentAuthorizationError>
  > => {
    const environmentId = selectedThread?.environmentId ?? null;
    if (selectedThread === null || environmentId === null || cwd === null) {
      return AsyncResult.failure<never, VcsActionUnavailableError>(
        Cause.fail(new VcsActionUnavailableError({ operation, environmentId, cwd })),
      );
    }
    if (!readEnvironmentScope(environmentId, AuthSourceControlWriteScope)) {
      return AsyncResult.failure<never, EnvironmentAuthorizationError>(
        Cause.fail(
          new EnvironmentAuthorizationError({
            requiredScope: AuthSourceControlWriteScope,
            message: m(msg("This connection cannot change source control.")),
          }),
        ),
      );
    }
    if (repository !== undefined) {
      noteRepositoryGitAction({ threadRef: { environmentId, threadId: selectedThread.id }, cwd });
    }
    const target = { environmentId, cwd };
    return vcsActionManager.track(appAtomRegistry, target, { operation, label }, () =>
      execute(target),
    );
  };

  return {
    initialize: () =>
      run("init", m(msg("Initializing repository")), (target) =>
        init({ environmentId: target.environmentId, input: { cwd: target.cwd } }),
      ),
    publish: (input: Omit<SourceControlPublishRepositoryInput, "cwd">) =>
      run("publish_repository", m(msg("Publishing repository")), (target) =>
        publishRepository({
          environmentId: target.environmentId,
          input: { cwd: target.cwd, ...input },
        }),
      ),
  };
}
