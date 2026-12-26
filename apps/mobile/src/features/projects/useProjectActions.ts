import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { planProjectRemoval } from "@t3tools/client-runtime/state/projects";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope, type ProjectIconOverride } from "@t3tools/contracts";
import { msg } from "gt-react-native";
import { useRef } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { parseProjectIcon } from "../../lib/projectIcon";
import { appAtomRegistry } from "../../state/atom-registry";
import { readUnloadedThreadCount } from "../../state/olderSettledShelf";
import { connectedEnvironmentIdsAtom, environmentPresentations } from "../../state/presentation";
import { projectEnvironment } from "../../state/projects";
import { readEnvironmentScope } from "../../state/session";
import { environmentThreadShells } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  clearComposerDraft,
  composerDraftsAtom,
  findNewTaskDraftKeys,
  retargetNewTaskDraft,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import type { HomeProjectScope } from "../home/homeThreadList";

/** Why these checkouts cannot be changed right now, read when the action runs. */
function changeBlocker(members: readonly EnvironmentProject[]) {
  const connected = appAtomRegistry.get(connectedEnvironmentIdsAtom);
  if (members.some((member) => !connected.includes(member.environmentId)))
    return m(msg("Connect every machine with this project to change this."));
  return members.every((member) =>
    readEnvironmentScope(member.environmentId, AuthOrchestrationOperateScope),
  )
    ? null
    : m(msg("This connection cannot change projects in this environment."));
}

/** One machine at a time, stopping with one alert at the first failure, as web does. */
async function changeMembers(
  members: readonly EnvironmentProject[],
  failureTitle: string,
  change: (member: EnvironmentProject) => Promise<AtomCommandResult<unknown, unknown>>,
) {
  const blocked = changeBlocker(members);
  if (blocked !== null) return Dialog.alert(failureTitle, blocked);
  for (const member of members) {
    // A machine can disconnect, or its access can be revoked, between writes.
    const revoked = changeBlocker([member]);
    if (revoked !== null) return Dialog.alert(failureTitle, revoked);
    const result = await change(member);
    if (result._tag === "Success") continue;
    if (!isAtomCommandInterrupted(result))
      Dialog.alert(
        failureTitle,
        thrownErrorMessage(squashAtomCommandFailure(result), m) ?? m(msg("An error occurred.")),
      );
    return;
  }
}

/**
 * Project actions for a project group. Name, icon and removal reach the checkouts the environment
 * filter shows; a pin belongs to the whole project, so it reaches every machine.
 */
export function useProjectActions() {
  const updateProject = useAtomCommand(projectEnvironment.update, { reportFailure: false });
  const deleteProject = useAtomCommand(projectEnvironment.delete, { reportFailure: false });
  const removing = useRef(false);

  const update = (
    scope: HomeProjectScope,
    members: readonly EnvironmentProject[],
    input: {
      readonly title?: string;
      readonly pinned?: boolean;
      readonly faviconPath?: null;
      readonly projectIcon?: ProjectIconOverride | null;
    },
  ) =>
    changeMembers(
      members,
      m(msg('Failed to update "{project}"', { project: scope.title })),
      (member) =>
        updateProject({
          environmentId: member.environmentId,
          input: { projectId: member.id, ...input },
        }),
    );

  const setPinned = (scope: HomeProjectScope, pinned: boolean) =>
    update(scope, scope.allProjects, { pinned });

  const rename = (scope: HomeProjectScope) =>
    Dialog.prompt({
      title: m(msg("Rename project")),
      initialValue: scope.title,
      confirmText: m(msg("Save", { $context: "verb, confirm button" })),
      onConfirm: (value) => {
        const title = value.trim();
        if (title === scope.title) return;
        if (!title) return Dialog.alert(m(msg("Project title cannot be empty")));
        void update(scope, scope.projects, { title });
      },
    });

  const chooseIcon = (scope: HomeProjectScope) => {
    const { projectIcon } = scope.representative;
    Dialog.prompt({
      title: m(msg("Choose project icon")),
      message: m(msg("Enter one emoji, or one or two letters or numbers.")),
      initialValue:
        projectIcon?.kind === "emoji"
          ? projectIcon.emoji
          : projectIcon?.kind === "monogram"
            ? projectIcon.text
            : "",
      confirmText: m(msg("Save", { $context: "verb, confirm button" })),
      onConfirm: (value) => {
        const icon = parseProjectIcon(value, scope.representative);
        if (icon === null)
          return Dialog.alert(
            m(msg("This cannot be used as an icon")),
            m(msg("Enter one emoji, or one or two letters or numbers.")),
          );
        void update(scope, scope.projects, { faviconPath: null, projectIcon: icon });
      },
    });
  };

  const resetIcon = (scope: HomeProjectScope) =>
    update(scope, scope.projects, { faviconPath: null, projectIcon: null });

  const remove = (scope: HomeProjectScope) => {
    if (removing.current) return;
    const members = scope.projects;
    const failureTitle = m(msg('Failed to remove "{project}"', { project: scope.title }));
    const blocked = changeBlocker(members);
    if (blocked !== null) return Dialog.alert(failureTitle, blocked);
    const threads = appAtomRegistry.get(environmentThreadShells.threadShellsAtom);
    const plan = planProjectRemoval(
      {
        members: members.map((member) => ({
          ...member,
          environmentLabel: appAtomRegistry.get(
            environmentPresentations.presentationAtom(member.environmentId),
          )?.entry.target.label,
        })),
        groupMemberCount: members.length,
        hasOtherMembers: members.length < scope.allProjects.length,
        checkouts: scope.allProjects,
        displayName: scope.title,
        threads,
        unloadedThreadCount: readUnloadedThreadCount(members, threads),
      },
      m,
    );
    const title =
      plan.targetKind === "checkout" ? m(msg("Remove checkout")) : m(msg("Remove project"));
    Dialog.confirm({
      title,
      message: plan.confirmationMessage,
      confirmText: title,
      destructive: true,
      onConfirm: async () => {
        removing.current = true;
        const removed: EnvironmentProject[] = [];
        await changeMembers(members, failureTitle, async (member) => {
          const result = await deleteProject({
            environmentId: member.environmentId,
            input: { projectId: member.id, force: true },
          });
          if (result._tag === "Success") removed.push(member);
          return result;
        })
          .then(() => settleRemovedProjectDrafts(plan.draftMoves(removed)))
          .finally(() => {
            removing.current = false;
          });
      },
    });
  };

  return { setPinned, rename, chooseIcon, resetIcon, remove };
}

/** Unsent work moves to a checkout that is left, and goes with the project when none is. */
export async function settleRemovedProjectDrafts(
  moves: ReturnType<ReturnType<typeof planProjectRemoval>["draftMoves"]>,
) {
  try {
    await waitForComposerDraftsLoaded();
    for (const { from, to } of moves) {
      for (const draftKey of findNewTaskDraftKeys(appAtomRegistry.get(composerDraftsAtom), {
        environmentId: from.environmentId,
        projectId: from.id,
      })) {
        if (to === undefined) clearComposerDraft(draftKey);
        else
          retargetNewTaskDraft(
            draftKey,
            { environmentId: to.environmentId, projectId: to.id },
            // Checkouts are grouped by repository, so the pull request still applies.
            { keepPullRequestWorkspace: true },
          );
      }
    }
  } catch (error) {
    console.warn("[project-removal] could not move or clear composer drafts", error);
  }
}
