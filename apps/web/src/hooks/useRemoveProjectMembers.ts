import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { planProjectRemoval } from "@t3tools/client-runtime/state/projects";
import { mapAtomCommandResult, settlePromise } from "@t3tools/client-runtime/state/runtime";
import { msg } from "gt-react";

import { useComposerDraftStore } from "../composerDraftStore";
import { m } from "../i18n/messages";
import { releaseProjectDraftUploads } from "../lib/composerDraftUploads";
import { readLocalApi } from "../localApi";
import type { SidebarProjectGroupMember } from "../sidebarProjectGrouping";
import { readThreadShells, waitForProjectRemoval } from "../state/entities";
import { readUnloadedThreadCount } from "../state/olderSettledShelf";
import { projectEnvironment } from "../state/projects";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { checkProjectAccess, reportProjectFailure } from "./useProjectGroupUpdate";

/**
 * Confirms, then deletes project entries and their threads. Files on disk are kept.
 * Resolves true only when every member was removed.
 */
export function useRemoveProjectMembers() {
  const deleteProject = useOrchestrationCommand(projectEnvironment.delete, {
    reportFailure: false,
  });

  return async (options: {
    readonly members: ReadonlyArray<SidebarProjectGroupMember>;
    /** Every checkout of the project; drafts move to one that stays. */
    readonly allMembers: ReadonlyArray<SidebarProjectGroupMember>;
    /** Checkouts in the shown group, which a machine filter can narrow. */
    readonly groupMemberCount: number;
    readonly hasOtherMembers: boolean;
    readonly displayName: string;
  }): Promise<boolean> => {
    const { members, allMembers } = options;
    const failureTitle = m(msg("Failed to remove project"));
    if (checkProjectAccess(members, failureTitle)) return false;
    const api = readLocalApi();
    if (!api) return false;

    const threads = readThreadShells();
    const { projectThreads, confirmationMessage } = planProjectRemoval(
      {
        members,
        groupMemberCount: options.groupMemberCount,
        hasOtherMembers: options.hasOtherMembers,
        displayName: options.displayName,
        threads,
        unloadedThreadCount: readUnloadedThreadCount(members, threads),
      },
      m,
    );
    const confirmed = await settlePromise(() =>
      api.dialogs.confirm(confirmationMessage, { variant: "destructive" }),
    );
    if (confirmed._tag === "Failure" || !confirmed.value) return false;
    // Access can be revoked while the confirm is open or between deletes.
    if (checkProjectAccess(members, failureTitle)) return false;

    const draftStore = useComposerDraftStore.getState();
    const remainingMember = allMembers.find(
      (candidate) =>
        !members.some(
          (member) =>
            member.environmentId === candidate.environmentId && member.id === candidate.id,
        ),
    );
    for (const member of members) {
      if (checkProjectAccess([member], failureTitle)) return false;
      const memberThreads = projectThreads.filter(
        (thread) => thread.environmentId === member.environmentId && thread.projectId === member.id,
      );
      const result = mapAtomCommandResult(
        await deleteProject({
          environmentId: member.environmentId,
          input: { projectId: member.id, force: true },
        }),
        () => undefined,
      );
      if (result._tag === "Failure") {
        reportProjectFailure(m(msg('Failed to remove "{title}"', { title: member.title })), result);
        return false;
      }
      const projectRef = scopeProjectRef(member.environmentId, member.id);
      await waitForProjectRemoval(projectRef);
      releaseProjectDraftUploads(
        projectRef,
        memberThreads.map((thread) => scopeThreadRef(thread.environmentId, thread.id)),
      );
      const projectDraftThread = draftStore.getDraftThreadByProjectRef(projectRef);
      if (projectDraftThread && remainingMember) {
        draftStore.setDraftThreadContext(projectDraftThread.draftId, {
          projectRef: scopeProjectRef(remainingMember.environmentId, remainingMember.id),
          environmentSelection: "manual",
          loadBalancedEnvironmentId: null,
        });
      } else if (projectDraftThread) {
        draftStore.clearDraftThread(projectDraftThread.draftId);
      }
      draftStore.clearProjectDraftThreadId(projectRef);
    }
    return true;
  };
}
