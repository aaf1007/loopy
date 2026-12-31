import type { BotSummary, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  PencilIcon,
  RotateCcwIcon,
  SquarePenIcon,
} from "lucide-react";
import { useRef } from "react";
import { useComposerDraftStore } from "~/composerDraftStore";

import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { useAgentStatus, useAgentChats, useOpenAgentChat, type AgentChat } from "./AgentChats";
import { BotAvatar } from "./BotAvatar";
import { openBotPanel } from "./botPanel";

function ChatItem({
  chat,
  current,
  workers,
}: {
  chat: AgentChat;
  current: boolean;
  workers: number;
}) {
  const gt = useGT();
  const open = useOpenAgentChat();
  const { dot, label } = useAgentStatus([chat]);
  const status =
    dot === "attention" || dot === "failed"
      ? label
      : workers
        ? gt("{count, plural, one {{count} subagent working} other {{count} subagents working}}", {
            count: workers,
          })
        : chat.draftId
          ? gt("Ready to start")
          : label;
  const prompt = useComposerDraftStore((state) =>
    chat.draftId ? state.getComposerDraft(chat.draftId)?.prompt.trim().slice(0, 80) : null,
  );
  return (
    <MenuItem onClick={() => void open(chat)} aria-current={current ? "page" : undefined}>
      <span className="min-w-0 flex-1">
        <span className="block truncate">{chat.title || prompt || gt("New chat")}</span>
        <span className="messenger-menu-detail">
          {chat.project} · {status}
        </span>
      </span>
      {current ? <CheckIcon /> : dot && <span data-chat-status={dot} />}
    </MenuItem>
  );
}

type ChatProps = {
  agent: BotSummary;
  active: ScopedThreadRef;
  activeWorkers: number;
  onFresh?: () => void;
  onRename?: () => void;
};
function ChatList({ agent, active, activeWorkers, onFresh, onRename }: ChatProps) {
  const gt = useGT();
  const chatsFor = useAgentChats(active.environmentId);
  const chats = chatsFor(agent);
  return (
    <>
      <div className="messenger-menu-label">{gt("Chats with {name}", { name: agent.name })}</div>
      <div className="messenger-menu-options">
        {chats.map((chat) => (
          <ChatItem
            key={chat.ref.threadId}
            chat={chat}
            current={active.threadId === chat.ref.threadId}
            workers={active.threadId === chat.ref.threadId ? activeWorkers : 0}
          />
        ))}
      </div>
      {chats.length > 0 && <MenuSeparator />}
      {agent.enabled && (
        <MenuItem
          onClick={() =>
            openBotPanel({ environmentId: active.environmentId, newChatFor: agent.id })
          }
        >
          <SquarePenIcon />
          {gt("New chat")}
        </MenuItem>
      )}
      {onFresh && agent.enabled && (
        <MenuItem onClick={onFresh}>
          <RotateCcwIcon />
          {gt("Continue fresh")}
        </MenuItem>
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
  activeWorkers,
  onRename,
  onFresh,
  edit,
}: ChatProps & { title: string | null; project: string; edit?: ChatEdit }) {
  const gt = useGT();
  const anchor = useRef<HTMLDivElement>(null);
  const draftTitle = useComposerDraftStore((state) =>
    title === null ? state.getDraftSessionByRef(active)?.chatName : undefined,
  );
  const label = title || draftTitle || gt("New chat");
  return (
    <div ref={anchor} data-agent-title className="messenger-chat-pill">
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
        <MenuPopup align="center" variant="messenger" sideOffset={7} anchor={anchor}>
          <ChatList
            agent={agent}
            active={active}
            activeWorkers={activeWorkers}
            {...(onFresh && { onFresh })}
            {...(onRename && { onRename })}
          />
        </MenuPopup>
      </Menu>
      {edit && <RenameChat {...edit} />}
    </div>
  );
}
