import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef, Teammate } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { appAtomRegistry } from "~/rpc/atomRegistry";

export function activeTeam(members: readonly Teammate[] | undefined, leadId: string) {
  return (members ?? [])
    .filter((member) => member.membership.leadId === leadId && member.enabled)
    .sort((a, b) => Number(b.kind === "coding") - Number(a.kind === "coding"));
}

type ChatPanel = { kind: "team"; leadId: string };
const panelAtom = Atom.make<{ thread: ScopedThreadRef; panel: ChatPanel } | null>(null).pipe(
  Atom.withLabel("messenger-panel"),
);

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

export function closeChatPanel() {
  appAtomRegistry.set(panelAtom, null);
}
