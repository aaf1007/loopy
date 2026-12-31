import {
  isCodingAgent,
  type BotDirectory,
  type BotConnectorApp,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
  type WeekdayPlan,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import type { DraftId } from "~/composerDraftStore";
import { requestConfirmDialog } from "~/confirmDialog";
import { appAtomRegistry } from "~/rpc/atomRegistry";

export type AgentCommands = {
  threadKey: string;
  agent?: { id: string; name: string };
  toggleTerminal?: () => void;
  continueFresh?: () => void;
  review?: () => void;
};
export const agentCommandsAtom = Atom.make<AgentCommands | null>(null).pipe(
  Atom.withLabel("agent-chat-commands"),
  Atom.keepAlive,
);

export function offerAgentCommands(commands: AgentCommands) {
  appAtomRegistry.set(agentCommandsAtom, commands);
  return () => {
    if (appAtomRegistry.get(agentCommandsAtom) === commands)
      appAtomRegistry.set(agentCommandsAtom, null);
  };
}

export type BotTab = "profile" | "memory" | "connectors";
export type BotPanel = {
  environmentId: EnvironmentId;
  botId?: string;
  newChatFor?: string;
  createAgent?: { name: string };
  teamFor?: string;
  memberOf?: string;
  docked?: boolean;
  projectId?: ProjectId;
  threadId?: ThreadId;
  draftId?: DraftId;
  tab?: BotTab;
  newServer?: BotConnectorApp;
  brief?: boolean;
  weekday?: boolean;
  details?: boolean;
  starter?: import("@t3tools/contracts").BotStarter;
};

export const showProjectsAtom = Atom.make(false).pipe(
  Atom.withLabel("show-projects"),
  Atom.keepAlive,
);

export function showProjects(open: boolean) {
  appAtomRegistry.set(showProjectsAtom, open);
}

export type MessengerDialog = "settings" | "apps" | "settings-apps";
export const messengerDialogAtom = Atom.make<MessengerDialog | null>(null).pipe(
  Atom.withLabel("messenger-dialog"),
);
export function showMessengerSettings(open: boolean) {
  appAtomRegistry.set(messengerDialogAtom, open ? "settings" : null);
}
export function showAppCatalog() {
  appAtomRegistry.set(
    messengerDialogAtom,
    appAtomRegistry.get(messengerDialogAtom) === "settings" ? "settings-apps" : "apps",
  );
}

export const chatListAtom = Atom.make<"activity" | "search" | null>(null).pipe(
  Atom.withLabel("messenger-list"),
);
export function openChatList(mode: "activity" | "search" | null) {
  appAtomRegistry.set(chatListAtom, mode);
}

export const botPanelAtom = Atom.make<BotPanel | null>(null).pipe(Atom.withLabel("bot-panel"));

export function startCodingProject(environmentId: EnvironmentId, directory: BotDirectory) {
  const agent = directory.bots.find((bot) => bot.enabled && isCodingAgent(bot));
  if (agent) return openBotPanel({ environmentId, newChatFor: agent.id });
  const taken = directory.bots.some((bot) => bot.name.toLowerCase() === "bolt");
  openBotPanel({ environmentId, createAgent: { name: taken ? "" : "Bolt" } });
}

export function openBotPanel(target: BotPanel | null): void {
  if (target?.newChatFor) showProjects(false);
  appAtomRegistry.set(botPanelAtom, target);
}

type BriefTarget = { environmentId: EnvironmentId; botId: string; weekday?: WeekdayPlan } | null;

export const briefTargetAtom = Atom.make<BriefTarget>(null).pipe(
  Atom.withLabel("bot-brief-target"),
);

let discardPrompt: { message: string } | null = null;

export function guardBrief(message: string) {
  const prompt = { message };
  discardPrompt = prompt;
  return () => {
    if (discardPrompt === prompt) discardPrompt = null;
  };
}

async function changeBrief(target: BriefTarget, afterClose?: () => void) {
  const current = appAtomRegistry.get(briefTargetAtom);
  const prompt = discardPrompt;
  if (
    current &&
    current.environmentId === target?.environmentId &&
    current.botId === target.botId &&
    (!target.weekday || current.weekday?.version === target.weekday.version)
  )
    return true;
  if (prompt && current) {
    const confirmed = await requestConfirmDialog(prompt.message, {
      variant: "destructive",
      initialFocus: "cancel",
    });
    if (!confirmed || prompt !== discardPrompt || appAtomRegistry.get(briefTargetAtom) !== current)
      return false;
    discardPrompt = null;
  }
  appAtomRegistry.set(briefTargetAtom, target);
  afterClose?.();
  return true;
}

export function openBrief(target: BriefTarget) {
  void changeBrief(target);
}

export function closeBrief(afterClose?: () => void) {
  return changeBrief(null, afterClose);
}
