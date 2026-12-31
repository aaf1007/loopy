import { useAtomValue } from "@effect/atom-react";
import { homeTeamProgress } from "@t3tools/client-runtime/bot-jobs";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ChevronRightIcon, SearchIcon } from "lucide-react";
import { useRef, useState } from "react";
import { composerTargetKey, useComposerDraftStore } from "~/composerDraftStore";
import { useEnvironments } from "~/state/environments";
import { useThreadSearch } from "~/state/queries";
import { useUiStateStore } from "~/uiStateStore";
import { resolveSidebarRowActivity } from "../Sidebar.logic";
import { projectsLayoutDot } from "../sidebar/projectsLayout.logic";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { AgentStatus, useAgentChats, useOpenAgentChat } from "./AgentChats";
import { BotAvatar } from "./BotAvatar";
import { chatListAtom, openChatList } from "./botPanel";
import { useBots, useOpenBotHome } from "./useBots";

function HostChats({
  environmentId,
  activity,
  query,
  label,
}: {
  environmentId: EnvironmentId;
  activity: boolean;
  query: string;
  label: string | null;
}) {
  const gt = useGT();
  const { data, issue } = useBots(environmentId);
  const open = useOpenAgentChat();
  const openHome = useOpenBotHome(environmentId);
  const chatsFor = useAgentChats(environmentId, { includeHomes: true });
  const search = useThreadSearch([environmentId], query);
  const matches = new Set(
    search.query === query.trim() ? search.matches.map((match) => match.threadId) : [],
  );
  const terms = query.toLocaleLowerCase().trim().split(/\s+/);
  const visited = useUiStateStore((state) => state.threadLastVisitedAtById);
  const drafts = useComposerDraftStore((state) => state.draftsByThreadKey);
  const unsent = activity
    ? (data?.bots ?? []).filter((bot) => !bot.homeThreadId && homeTeamProgress(bot)?.reviewDraft)
    : [];
  const conversations = (data?.bots ?? []).flatMap((bot) =>
    chatsFor(bot).flatMap((chat) => {
      if (chat.home && unsent.includes(bot)) return [];
      const thread = chat.thread;
      const prompt = drafts[composerTargetKey(chat.draftId ?? chat.ref)]?.prompt.trim();
      const activityDot = thread
        ? projectsLayoutDot(
            resolveSidebarRowActivity(thread, {
              localLastVisitedAt: visited[scopedThreadKey(chat.ref)],
              wokeAt: null,
            }),
          )
        : null;
      const dot = chat.reviewDraft
        ? "attention"
        : chat.teamWorking && activityDot !== "failed" && activityDot !== "attention"
          ? "working"
          : activityDot;
      const title = chat.home ? bot.name : chat.title || prompt || gt("New chat");
      const haystack = [bot.name, title, thread?.title, chat.project, thread?.branch, prompt]
        .join(" ")
        .toLocaleLowerCase();
      if (activity && !dot && !prompt && !thread?.latestRun) return [];
      if (!matches.has(chat.ref.threadId) && !terms.every((term) => haystack.includes(term)))
        return [];
      const needs = dot === "attention" || dot === "failed";
      const rank = needs ? 0 : dot === "working" ? 1 : dot === "unread" ? 2 : prompt ? 3 : 4;
      const status = chat.reviewDraft
        ? gt("Review email")
        : dot === "failed"
          ? gt("Chat failed")
          : needs
            ? gt("Needs you")
            : dot === "working"
              ? gt("Working", { $context: "thread status" })
              : dot === "unread"
                ? gt("Unread")
                : prompt
                  ? gt("Draft")
                  : thread?.latestRun?.status === "completed"
                    ? gt("Done", { $context: "thread status" })
                    : "";
      const detail = chat.home
        ? prompt || (thread?.title !== bot.name ? thread?.title : "")
        : bot.name;
      const caption = [detail, chat.project, status].filter(Boolean).join(" · ");
      return [{ bot, chat, title, caption, rank, dot, at: chat.at }];
    }),
  );
  const rows = [
    ...conversations,
    ...unsent.map((bot) => ({
      bot,
      chat: null,
      title: bot.name,
      caption: gt("Review email"),
      rank: 0,
      dot: "attention",
      at: homeTeamProgress(bot)!.createdAt,
    })),
  ];
  if (activity) rows.sort((a, b) => a.rank - b.rank || b.at.localeCompare(a.at));
  const [limit, show] = useState(40);
  return (
    <>
      {label && <p className="px-2 pt-2 text-xs text-(--chat-faint)">{label}</p>}
      {rows.slice(0, limit).map(({ bot, chat, title, caption, dot }) => (
        <button
          key={chat ? scopedThreadKey(chat.ref) : bot.id}
          className="messenger-list-item"
          type="button"
          onClick={() => {
            openChatList(null);
            if (chat) void open(chat);
            else void openHome(bot);
          }}
        >
          <BotAvatar avatar={bot} size={24} />
          <span className="min-w-0 flex-1">
            <span className="block truncate">{title}</span>
            {caption && (
              <span className="mt-0.5 block truncate text-xs text-(--chat-faint)">{caption}</span>
            )}
          </span>
          {!chat ? (
            <span data-chat-status="attention" role="img" aria-label={gt("Review email")} />
          ) : dot ? (
            <AgentStatus chats={[chat]} />
          ) : (
            <ChevronRightIcon size={15} className="text-(--chat-faint)" />
          )}
        </button>
      ))}
      {rows.length > limit && (
        <button type="button" className="messenger-list-item" onClick={() => show(limit + 40)}>
          {gt("Show more")}
        </button>
      )}
      {(issue || search.failed || rows.length === 0) && (
        <p role="status" className="px-2 py-4 text-center text-caption text-(--chat-sub)">
          {issue
            ? gt("Bot unavailable")
            : search.failed
              ? gt("Search failed")
              : search.isPending || !data
                ? gt("Searching…")
                : activity
                  ? gt("Nothing else needs you right now")
                  : gt("No matches.")}
        </p>
      )}
    </>
  );
}

function ChatResults({ activity }: { activity: boolean }) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const hosts = environments.filter((e) => e.serverConfig?.environment.capabilities.bots);
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  return (
    <DialogPopup variant="messenger" initialFocus={activity ? undefined : input}>
      <DialogTitle>{activity ? gt("Activity") : gt("Search")}</DialogTitle>
      <div className="messenger-dialog-body">
        {activity ? (
          <p className="text-caption text-(--chat-sub)">
            {gt("Questions, drafts and recent results")}
          </p>
        ) : (
          <label className="flex min-h-10 items-center gap-2 rounded-full bg-(--chat-field) px-3.5 focus-within:inset-ring-2 focus-within:inset-ring-(--chat-focus)">
            <SearchIcon size={16} className="shrink-0 text-(--chat-sub)" />
            <input
              type="search"
              ref={input}
              value={query}
              onChange={(e) => setQuery(e.currentTarget.value)}
              aria-label={gt("Search chats")}
              placeholder={gt("Names, projects or messages")}
              className="min-w-0 flex-1 outline-none placeholder:text-(--chat-faint)"
            />
          </label>
        )}
        <div className="-mx-1.25 mt-2.5 flex flex-col gap-0.5">
          {hosts.map((host) => (
            <HostChats
              key={host.environmentId}
              environmentId={host.environmentId}
              activity={activity}
              query={query}
              label={hosts.length > 1 ? host.label : null}
            />
          ))}
        </div>
      </div>
    </DialogPopup>
  );
}

export function ChatDirectory() {
  const mode = useAtomValue(chatListAtom);
  if (!mode) return null;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) openChatList(null);
      }}
    >
      <ChatResults activity={mode === "activity"} />
    </Dialog>
  );
}
