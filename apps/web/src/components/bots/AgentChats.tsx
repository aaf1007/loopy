import { homeTeamProgress, type BotIdentity } from "@t3tools/client-runtime/bot-jobs";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { teamJobActive } from "@t3tools/contracts";
import type { BotSummary, EnvironmentId, ProjectId, ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { MessageCircleIcon, PencilLineIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { cn } from "~/lib/utils";
import { useHiddenThreadKeys, useProjects, useQuietThreadShells } from "~/state/entities";
import { buildThreadRouteParams } from "~/threadRoutes";
import type { SidebarThreadSummary } from "~/types";
import { useUiStateStore } from "~/uiStateStore";
import { resolveSidebarRowActivity } from "../Sidebar.logic";
import { projectsLayoutDot } from "../sidebar/projectsLayout.logic";

import { Tooltip, TooltipTrigger, TooltipPopup } from "../ui/tooltip";
import { useSidebar } from "../ui/sidebar";
import { openBotPanel } from "./botPanel";

export type AgentChat = {
  ref: ScopedThreadRef;
  project: string;
  projectId: ProjectId;
  title: string | undefined;
  home?: boolean;
  teamWorking?: boolean;
  reviewDraft?: boolean;
  at: string;
} & ({ draftId: DraftId; thread?: never } | { thread: SidebarThreadSummary; draftId?: never });

export function useAgentChats(environmentId: EnvironmentId, options?: { includeHomes: boolean }) {
  const threads = useQuietThreadShells();
  const hidden = useHiddenThreadKeys();
  const projects = useProjects();
  const drafts = useComposerDraftStore((state) => state.draftThreadsByThreadKey);
  const names = new Map(
    projects
      .filter((project) => project.environmentId === environmentId && !project.archivedAt)
      .map((project) => [project.id, project.title]),
  );
  const chats = new Map<string, AgentChat[]>();
  const seen = new Set<string>();
  const keyFor = (id: string, leadId?: string) => JSON.stringify([leadId, id]);
  function add(identity: { id: string; leadId?: string }, chat: AgentChat) {
    const id = keyFor(identity.id, identity.leadId);
    const key = scopedThreadKey(chat.ref);
    if (seen.has(key) || hidden.has(key)) return;
    seen.add(key);
    const group = chats.get(id) ?? [];
    group.push(chat);
    chats.set(id, group);
  }
  for (const thread of threads) {
    if (
      thread.environmentId !== environmentId ||
      thread.archivedAt ||
      !thread.bot ||
      (thread.bot.home && !options?.includeHomes) ||
      thread.lineage.sideChat ||
      thread.lineage.relationshipToParent === "subagent" ||
      thread.delegatedFrom
    )
      continue;
    const project = thread.bot.home ? "" : names.get(thread.projectId);
    if (project === undefined) continue;
    add(thread.bot, {
      thread,
      title: thread.title,
      projectId: thread.projectId,
      home: !!thread.bot.home,
      ref: scopeThreadRef(environmentId, thread.id),
      project,
      at: thread.updatedAt,
    });
  }
  for (const [id, draft] of Object.entries(drafts)) {
    if (
      draft.environmentId !== environmentId ||
      draft.promotedTo ||
      !draft.bot ||
      (draft.bot.home && !options?.includeHomes)
    )
      continue;
    const project = draft.bot.home ? "" : names.get(draft.projectId);
    if (project === undefined) continue;
    add(draft.bot, {
      draftId: DraftId.make(id),
      title: draft.chatName,
      projectId: draft.projectId,
      home: !!draft.bot.home,
      ref: scopeThreadRef(environmentId, draft.threadId),
      project,
      at: draft.createdAt,
    });
  }
  for (const list of chats.values()) list.sort((a, b) => b.at.localeCompare(a.at));
  return (agent: BotIdentity | undefined) => {
    if (!agent) return [];
    const list = chats.get(keyFor(agent.id, agent.membership?.leadId)) ?? [];
    if (!agent.teamProgress?.length) return list;
    const busy = new Set(agent.teamProgress.filter(teamJobActive).map((entry) => entry.threadId));
    const review = homeTeamProgress(agent)?.reviewDraft;
    return list.map((chat) => {
      if (review && chat.home && chat.ref.threadId === agent.homeThreadId) {
        return { ...chat, reviewDraft: true };
      }
      return busy.has(chat.home ? null : chat.ref.threadId) ? { ...chat, teamWorking: true } : chat;
    });
  };
}

export function useNavigateAgentChat() {
  const navigate = useNavigate();
  return (chat: AgentChat) => {
    if (chat.draftId) return navigate({ to: "/draft/$draftId", params: { draftId: chat.draftId } });
    return navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(chat.ref) });
  };
}

export function useOpenAgentChat() {
  const open = useNavigateAgentChat();
  const { isMobile, setOpenMobile } = useSidebar();
  return (chat: AgentChat) => {
    if (isMobile) setOpenMobile(false);
    return open(chat);
  };
}

export function useAgentStatus(chats: readonly AgentChat[]) {
  const gt = useGT();
  const dot = useUiStateStore((state) => {
    let result = null;
    for (const chat of chats) {
      if (chat.reviewDraft) return "attention" as const;
      if (chat.teamWorking) result = "working" as const;
      if (!chat.thread) continue;
      const status = projectsLayoutDot(
        resolveSidebarRowActivity(chat.thread, {
          localLastVisitedAt: state.threadLastVisitedAtById[scopedThreadKey(chat.ref)],
          wokeAt: null,
        }),
      );
      if (status === "attention" || status === "failed") return status;
      if (status === "working" || !result) result = status;
    }
    return result;
  });
  const label =
    dot === "attention"
      ? gt("Needs you")
      : dot === "working"
        ? gt("Working", { $context: "thread status" })
        : dot === "failed"
          ? gt("Chat failed")
          : gt("Done", { $context: "thread status" });
  return { dot, label };
}

export function AgentStatus({
  chats,
  row = false,
}: {
  chats: readonly AgentChat[];
  row?: boolean;
}) {
  const { dot, label } = useAgentStatus(chats);
  if (!dot)
    return row ? (
      <MessageCircleIcon className="size-3.5 shrink-0 text-sidebar-muted-foreground" />
    ) : null;
  return (
    <Tooltip>
      <TooltipTrigger render={<span data-chat-status={dot} role="img" aria-label={label} />} />
      <TooltipPopup side="top">{label}</TooltipPopup>
    </Tooltip>
  );
}

export function ChatRow({
  chat,
  active,
  open,
}: {
  chat: AgentChat;
  active: boolean;
  open: (chat: AgentChat) => void;
}) {
  const gt = useGT();
  const key = scopedThreadKey(chat.ref);
  const prompt = useComposerDraftStore((state) =>
    chat.draftId ? state.getComposerDraft(chat.draftId)?.prompt.trim().slice(0, 80) : null,
  );
  const title = chat.title || prompt || gt("New chat");
  return (
    <button
      type="button"
      data-agent-chat={key}
      aria-current={active ? "page" : undefined}
      onClick={() => open(chat)}
      className={cn(
        "flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-lg px-2 text-start text-caption outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        active
          ? "bg-sidebar-row-active font-medium text-sidebar-foreground"
          : "text-sidebar-foreground/80",
      )}
    >
      {chat.draftId && prompt ? (
        <PencilLineIcon
          className="size-3.5 shrink-0 text-sidebar-muted-foreground"
          aria-label={gt("Draft")}
        />
      ) : (
        <AgentStatus chats={[chat]} row />
      )}
      <span className="min-w-0 flex-1 truncate">{title}</span>
      <span className="max-w-1/3 truncate text-2xs font-normal text-sidebar-muted-foreground">
        {chat.project}
      </span>
    </button>
  );
}

export function AgentChats({
  bot,
  chats,
  selected,
}: {
  bot: BotSummary;
  chats: readonly AgentChat[];
  selected: AgentChat;
}) {
  const gt = useGT();
  const open = useOpenAgentChat();
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? chats : chats.slice(0, 8);
  const rows = visible.includes(selected) ? visible : [...visible, selected];
  return (
    <div className="messenger-threads ms-[1.625rem] mb-2 space-y-px border-s border-sidebar-border/80 ps-2">
      {rows.map((chat) => (
        <ChatRow key={chat.ref.threadId} chat={chat} active={chat === selected} open={open} />
      ))}
      {chats.length > 8 && (
        <button
          type="button"
          className="px-2 py-1 text-xs text-sidebar-muted-foreground hover:text-sidebar-foreground"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? gt("Show less") : gt("Show more")}
        </button>
      )}
      {bot.enabled && (
        <button
          type="button"
          className="flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-lg px-2 text-caption text-sidebar-muted-foreground outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          aria-label={gt("New chat with {name}", { name: bot.name })}
          onClick={() =>
            openBotPanel({ environmentId: selected.ref.environmentId, newChatFor: bot.id })
          }
        >
          <PlusIcon className="size-3.5" />
          {gt("New chat")}
        </button>
      )}
    </div>
  );
}
