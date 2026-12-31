import type { BotSummary, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon, ChevronDownIcon, ChevronRightIcon, SquarePenIcon } from "lucide-react";
import { useComposerDraftStore } from "~/composerDraftStore";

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
        <span className="block truncate">{chat.title || prompt || gt("New chat")}</span>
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
  const draftTitle = useComposerDraftStore((state) =>
    title === null ? state.getDraftSessionByRef(active)?.chatName : undefined,
  );
  const label = title || draftTitle || gt("New chat");
  return (
    <div data-agent-title className="messenger-chat-pill">
      <button
        type="button"
        aria-label={gt("{name} details", { name: agent.name })}
        className="messenger-profile"
        onClick={() =>
          openBotPanel({ environmentId: active.environmentId, botId: agent.id, details: true })
        }
      >
        <BotAvatar avatar={agent} size={22} />
        <span className="truncate">{agent.name}</span>
        <ChevronRightIcon className="size-3 shrink-0 text-(--chat-faint)" />
      </button>
      <Menu>
        <MenuTrigger
          aria-label={gt("Switch chats · {project} · {title}", { project, title: label })}
          render={<button type="button" className="messenger-switch" />}
        >
          <span className="truncate">
            <span className="messenger-project">{project} · </span>
            {label}
          </span>
          <ChevronDownIcon className="size-3.5 shrink-0" />
        </MenuTrigger>
        <MenuPopup align="center" className="w-72">
          <ChatList agent={agent} active={active} />
        </MenuPopup>
      </Menu>
    </div>
  );
}
