import { useRef, useState } from "react";
import {
  Bookmark,
  Check,
  ChevronDown,
  MessageCirclePlus,
  Pencil,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { activeChat } from "../chats.ts";
import type { Bot, Chat, LocalData } from "../domain.ts";
import type { ChatActions } from "./Conversation.tsx";
import { Avatar } from "./Avatar.tsx";
import { Dialog, errorMessage, IconButton, run } from "./shared.tsx";
import "./chats.css";

export function ChatMenu({
  bot,
  local,
  actions,
  forget,
}: {
  bot: Bot;
  local: LocalData;
  actions: ChatActions;
  forget: (chatId: string) => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const [rename, setRename] = useState<Chat>();
  const [error, setError] = useState("");
  const active = activeChat(local, bot.id);
  const chats = local.chats.filter((item) => item.botId === bot.id);
  function choose(action: () => void) {
    return () => {
      menu.current?.hidePopover();
      action();
    };
  }
  const select = (chat?: Chat) => {
    const selected = active?.id === chat?.id;
    const unread = local.links.some(
      (link) => link.botId === bot.id && link.chatId === chat?.id && link.delivery?.unread,
    );
    return (
      <div key={chat?.id ?? "main"} className="chat-option">
        <button
          aria-current={selected || undefined}
          onClick={choose(() => actions.openChat(bot.id, chat?.id))}
        >
          {selected ? <Check /> : unread ? <i className="signal working" /> : <i />}
          <span className="truncate">{chat ? chat.title || "New conversation" : "Main chat"}</span>
        </button>
        {chat && (
          <>
            <IconButton
              title="Rename conversation"
              onClick={choose(() => {
                setError("");
                setRename(chat);
              })}
            >
              <Pencil />
            </IconButton>
            <IconButton
              title="Delete conversation"
              onClick={choose(() =>
                actions.confirm(
                  "Delete this conversation, its messages and its saved replies? Linked T3 work will move to the main chat. Your bot’s notes will stay.",
                  async () => {
                    await run({ type: "deleteChat", botId: bot.id, chatId: chat.id });
                    forget(chat.id);
                  },
                  "Delete conversation",
                ),
              )}
            >
              <Trash2 />
            </IconButton>
          </>
        )}
      </div>
    );
  };
  return (
    <>
      <button
        className="identity"
        popoverTarget="conversations"
        aria-label={"Conversations with " + bot.name}
      >
        <Avatar face={bot.avatar} size={22} />
        <b className="truncate">{bot.name}</b>
        {active && <span className="truncate">{active.title || "New conversation"}</span>}
        <ChevronDown />
      </button>
      <div className="chat-menu" id="conversations" popover="auto" ref={menu}>
        <p>Conversations</p>
        <div className="chat-list">
          {select()}
          {chats.map(select)}
        </div>
        <button onClick={choose(actions.newChat)}>
          <MessageCirclePlus />
          New conversation
        </button>
        <button onClick={choose(actions.bookmarks)}>
          <Bookmark />
          Saved replies
        </button>
        <button onClick={choose(actions.profile)}>
          <SlidersHorizontal />
          Bot settings
        </button>
      </div>
      {rename && (
        <Dialog title="Rename conversation" close={() => setRename(undefined)}>
          <form
            className="stack"
            onSubmit={async (event) => {
              event.preventDefault();
              try {
                await run({
                  type: "renameChat",
                  botId: bot.id,
                  chatId: rename.id,
                  title: rename.title,
                });
                setRename(undefined);
              } catch (cause) {
                setError(errorMessage(cause));
              }
            }}
          >
            <input
              data-focus
              required
              aria-label="Conversation name"
              autoComplete="off"
              maxLength={72}
              value={rename.title}
              onChange={(event) => setRename({ ...rename, title: event.target.value })}
            />
            {error && <p role="alert">{error}</p>}
            <div className="actions">
              <button className="primary" disabled={!rename.title.trim()}>
                Rename
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </>
  );
}
