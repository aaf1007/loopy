import type { BotSummary, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon, ChevronDownIcon, ChevronRightIcon, SquarePenIcon } from "lucide-react";
import { useComposerDraftStore } from "~/composerDraftStore";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { useAgentChats, useOpenAgentChat, type AgentChat } from "./AgentChats";
import { BotAvatar } from "./BotAvatar";
import { openBotPanel } from "./botPanel";

function ChatItem({ chat, current }: { chat: AgentChat; current: boolean }) {
  const gt = useGT();
  const open = useOpenAgentChat();
  const prompt = useComposerDraftStore((state) =>
    chat.draftId ? state.getComposerDraft(chat.draftId)?.prompt.trim().slice(0, 80) : null,
  );
  return (
    <MenuItem onClick={() => void open(chat)} aria-current={current ? "page" : undefined}>
      <span className="min-w-0 flex-1">
        <span className="block truncate">{chat.thread?.title || prompt || gt("New chat")}</span>
        <span className="block truncate text-xs text-muted-foreground">{chat.project}</span>
      </span>
      {current && <CheckIcon />}
    </MenuItem>
  );
}

type ChatProps = { agent: BotSummary; active: ScopedThreadRef };
function ChatList({ agent, active }: ChatProps) {
  const gt = useGT();
  const chats = useAgentChats(active.environmentId).get(agent.id) ?? [];
  return (
    <>
      {chats.map((chat) => (
        <ChatItem
          key={chat.ref.threadId}
          chat={chat}
          current={active.threadId === chat.ref.threadId}
        />
      ))}
      {agent.enabled && (
        <>
          {chats.length > 0 && <MenuSeparator />}
          <MenuItem
            onClick={() =>
              openBotPanel({ environmentId: active.environmentId, newChatFor: agent.id })
            }
          >
            <SquarePenIcon />
            {gt("New chat")}
          </MenuItem>
        </>
      )}
    </>
  );
}

export function AgentChatTitle({
  agent,
  active,
  title,
  project,
}: ChatProps & { title: string | null; project: string }) {
  const gt = useGT();
  const label = title || gt("New chat");
  return (
    <div
      data-agent-title
      className="flex h-10 max-w-full min-w-0 items-center rounded-full border border-foreground/5 bg-card p-0.5 text-sm shadow-chat md:h-11"
    >
      <button
        type="button"
        aria-label={gt("{name} details", { name: agent.name })}
        className="inline-flex h-full max-w-1/2 min-w-0 shrink-0 cursor-pointer items-center gap-2 rounded-s-full rounded-e-sm ps-2.5 pe-1 font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        onClick={() =>
          openBotPanel({ environmentId: active.environmentId, botId: agent.id, details: true })
        }
      >
        <BotAvatar avatar={agent.avatar} size={22} />
        <span className="truncate @max-[16rem]/agent-header:hidden">{agent.name}</span>
        <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground/60" />
      </button>
      <Menu>
        <MenuTrigger
          aria-label={gt("Switch chats · {project} · {title}", { project, title: label })}
          render={<Button className="min-w-0 shrink" size="sm-pill" variant="ghost-muted" />}
        >
          <span className="hidden max-w-28 shrink-0 truncate @min-[31rem]/agent-header:block">
            {project} ·
          </span>
          <span className="max-w-68 truncate">{label}</span>
          <ChevronDownIcon className="size-3.5 shrink-0" />
        </MenuTrigger>
        <MenuPopup align="center" className="w-72">
          <ChatList agent={agent} active={active} />
        </MenuPopup>
      </Menu>
    </div>
  );
}
