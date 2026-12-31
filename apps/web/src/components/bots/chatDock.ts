import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type {
  AssignmentChat,
  EnvironmentId,
  OrchestrationV2Subagent,
  ProjectId,
  RunId,
  ScopedThreadRef,
  Teammate,
  TeamItem,
  ThreadId,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import type { KeyboardEvent } from "react";
import { useMediaQuery } from "~/hooks/useMediaQuery";
import { isStrayEscape } from "~/lib/escapeKey";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { useMessengerShell } from "../ui/sidebar";
import { useEnvironment } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { appAtomRegistry } from "~/rpc/atomRegistry";

export function activeTeam(members: readonly Teammate[] | undefined, leadId: string) {
  return (members ?? [])
    .filter((member) => member.membership.leadId === leadId && member.enabled)
    .sort((a, b) => Number(b.kind === "coding") - Number(a.kind === "coding"));
}

export type MemoryAction = "remember" | "forget" | "restore";
export type TeamChat = {
  teamItems?: readonly TeamItem[];
  teamRequest?: { ask: (() => void) | undefined };
  removedNote?: string | null;
  recordNote?: (version: string, action: MemoryAction) => void;
  ref: ScopedThreadRef;
  title: string;
  draft: boolean;
  projectId: ProjectId | undefined;
  projectName: string | undefined;
  agents: readonly OrchestrationV2Subagent[];
};

export function memberWork(chat: TeamChat, member: Teammate) {
  return chat.agents
    .filter(
      (agent): agent is OrchestrationV2Subagent & { childThreadId: ThreadId } =>
        agent.origin === "app_owned" &&
        !!agent.childThreadId &&
        agent.threadId === chat.ref.threadId &&
        agent.botAssignment?.lead.id === member.membership.leadId &&
        agent.botAssignment.member?.id === member.id &&
        (!chat.projectId || agent.botAssignment.projectId === chat.projectId),
    )
    .reverse();
}

export function assignmentTarget(task: OrchestrationV2Subagent): AssignmentChat | undefined {
  const { threadId, childThreadId, runId, botAssignment: assignment } = task;
  if (!childThreadId || !runId || !assignment || task.origin !== "app_owned" || task.remoteChild)
    return;
  return { threadId, taskId: task.id, childThreadId, runId, assignment };
}

export function useSideAccess(environmentId: EnvironmentId) {
  const host = useEnvironment(environmentId);
  const messenger = useMessengerShell();
  const allowed = useAtomValue(serverEnvironment.botsSidePost.permissionAtom(environmentId));
  return messenger && allowed && !!host?.serverConfig?.environment.capabilities.botSideChats;
}

export function useOpenAssignment(thread: ScopedThreadRef) {
  const access = useSideAccess(thread.environmentId);
  return (task: OrchestrationV2Subagent) => {
    if (!task.childThreadId || task.threadId !== thread.threadId) return;
    const target = assignmentTarget(task);
    if (!access || !target) {
      useRightPanelStore.getState().openThread(thread, task.childThreadId);
      return;
    }
    showChatPanel(thread, { kind: "side", leadId: target.assignment.lead.id, target });
  };
}

type ChatPanel =
  | { kind: "team-side"; leadId: string; jobId: string; memberId: string }
  | { kind: "workspace"; leadId: string; runId?: RunId }
  | { kind: "profile"; leadId: string; section?: "details" | "memory" | "apps" }
  | { kind: "team"; leadId: string; memberId?: string }
  | { kind: "side"; leadId: string; target: AssignmentChat };
const panelAtom = Atom.make<{ thread: ScopedThreadRef; panel: ChatPanel } | null>(null).pipe(
  Atom.withLabel("messenger-panel"),
);

export function isChatInspector(panel: ChatPanel | null) {
  return panel?.kind === "profile" || panel?.kind === "workspace";
}

export function useInspectorOverlay(panel: ChatPanel | null) {
  return useMediaQuery("(min-width: 648px) and (max-width: 1049px)") && isChatInspector(panel);
}

export function useChatPanel(thread: ScopedThreadRef | null) {
  const panel = useAtomValue(panelAtom);
  const workspace = useRightPanelStore(
    (state) => selectThreadRightPanelState(state.byThreadKey, thread).isOpen,
  );
  return !workspace && thread && panel && scopedThreadKey(panel.thread) === scopedThreadKey(thread)
    ? panel.panel
    : null;
}

export function showChatPanel(thread: ScopedThreadRef, panel: ChatPanel) {
  const workspace = useRightPanelStore.getState();
  if (selectThreadRightPanelState(workspace.byThreadKey, thread).isOpen) workspace.close(thread);
  appAtomRegistry.set(panelAtom, { thread, panel });
}

export function onPanelEscape(
  event: KeyboardEvent<HTMLElement>,
  dismiss: () => void = closeChatPanel,
) {
  if (event.key !== "Escape" || event.defaultPrevented || isStrayEscape(event.nativeEvent)) return;
  // A dialog owns Escape even before focus has moved from its opener.
  if (event.currentTarget.ownerDocument.querySelector('[data-slot="dialog-popup"][data-open]'))
    return;
  event.preventDefault();
  event.stopPropagation();
  dismiss();
}

export function closeChatPanel() {
  appAtomRegistry.set(panelAtom, null);
}
