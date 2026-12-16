import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import type { DraftId } from "~/composerDraftStore";
import { appAtomRegistry } from "~/rpc/atomRegistry";

export type BotTab = "profile" | "memory" | "connectors";
export type BotPanel = {
  environmentId: EnvironmentId;
  botId?: string;
  projectId?: ProjectId;
  threadId?: ThreadId;
  draftId?: DraftId;
  tab?: BotTab;
};

export const botPanelAtom = Atom.make<BotPanel | null>(null).pipe(Atom.withLabel("bot-panel"));

export function openBotPanel(target: BotPanel | null): void {
  appAtomRegistry.set(botPanelAtom, target);
}
