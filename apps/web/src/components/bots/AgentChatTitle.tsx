import type { BotSummary, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  PencilIcon,
  SquarePenIcon,
} from "lucide-react";
import { useRef } from "react";
import { useComposerDraftStore } from "~/composerDraftStore";

import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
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

type ChatProps = { agent: BotSummary; active: ScopedThreadRef; onRename?: () => void };
function ChatList({ agent, active, onRename }: ChatProps) {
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
      {onRename && (
        <MenuItem onClick={onRename}>
          <PencilIcon />
          {gt("Rename this chat")}
        </MenuItem>
      )}
    </>
  );
}

type ChatEdit = { initial: string; save: (title: string) => void; cancel: () => void };
function RenameChat({ initial, save, cancel }: ChatEdit) {
  const gt = useGT();
  const input = useRef<HTMLInputElement>(null);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) cancel();
      }}
    >
      <DialogPopup variant="messenger" initialFocus={input}>
        <DialogTitle>{gt("Rename chat")}</DialogTitle>
        <form
          className="messenger-dialog-body"
          onSubmit={(event) => {
            event.preventDefault();
            if (input.current) save(input.current.value);
          }}
        >
          <label className="messenger-field">
            {gt("Chat name")}
            <input
              ref={input}
              defaultValue={initial}
              maxLength={62}
              required
              pattern=".*\S.*"
              autoComplete="off"
              onFocus={(event) => event.currentTarget.select()}
            />
          </label>
          <div className="messenger-actions">
            <button type="button" onClick={cancel}>
              {gt("Cancel")}
            </button>
            <button type="submit" className="messenger-solid">
              {gt("Save")}
            </button>
          </div>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

export function AgentChatTitle({
  agent,
  active,
  title,
  project,
  onRename,
  edit,
}: ChatProps & { title: string | null; project: string; edit?: ChatEdit }) {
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
          <ChatList agent={agent} active={active} {...(onRename && { onRename })} />
        </MenuPopup>
      </Menu>
      {edit && <RenameChat {...edit} />}
    </div>
  );
}
