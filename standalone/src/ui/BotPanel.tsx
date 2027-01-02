import { useMemo, type ReactNode } from "react";
import { Bookmark, ChevronRight, FileText, Monitor, Pencil, X } from "lucide-react";
import { isFileMessage, type FileMessage } from "../documents.ts";
import type { Bot, LocalData } from "../domain.ts";
import { engineNames } from "../engine.ts";
import { Avatar } from "./Avatar.tsx";
import { ModelButton } from "./ChatModel.tsx";
import type { ChatActions } from "./Conversation.tsx";
import { IconButton } from "./shared.tsx";
import "./details.css";

function botFiles(local: LocalData, botId: string) {
  const files = new Map<string, { file: FileMessage; count: number }>();
  for (const item of local.messages) {
    if (item.botId !== botId || !isFileMessage(item)) continue;
    const key = JSON.stringify([item.chatId, item.engine, item.document.name]);
    files.set(key, { file: item, count: (files.get(key)?.count ?? 0) + 1 });
  }
  return [...files.values()].sort((a, b) => b.file.createdAt - a.file.createdAt);
}

export function BotPanel({
  bot,
  local,
  actions,
  threads,
  close,
  feedback,
}: {
  bot: Bot;
  local: LocalData;
  actions: ChatActions;
  threads: () => void;
  close: () => void;
  feedback: ReactNode;
}) {
  const files = useMemo(() => botFiles(local, bot.id), [local, bot.id]);
  const saved = local.messages.filter((m) => m.botId === bot.id && m.saved).length;
  const linked = local.links.filter((m) => m.botId === bot.id).length;
  const shared = bot.subscription?.shareNotes ? engineNames[bot.subscription.engine] : undefined;
  return (
    <section aria-label="Bot details" id="bot-panel" className="work-panel">
      <header className="work-header">
        <h2>Bot details</h2>
        <div className="top-tools right">
          <IconButton title="Edit bot" onClick={actions.profile}>
            <Pencil />
          </IconButton>
          <IconButton title="Close bot details" onClick={close}>
            <X />
          </IconButton>
        </div>
      </header>
      {feedback}
      <div className="bot-details">
        <div className="bot-summary">
          <Avatar face={bot.avatar} size={52} />
          <strong>{bot.name}</strong>
          {bot.instructions && <p>{bot.instructions}</p>}
          <ModelButton bot={bot} open={actions.model} />
        </div>
        <section>
          <div className="between">
            <h3>Memory</h3>
            <button className="inline-action" onClick={actions.profile}>
              Edit
            </button>
          </div>
          {bot.notes ? (
            <p className="bot-memory">{bot.notes}</p>
          ) : (
            <p>Tell {bot.name} what to remember across chats.</p>
          )}
          <small>{shared ? "Shared with " + shared : "On this Mac"}</small>
        </section>
        <section>
          <h3>Files</h3>
          {!files.length && (
            <p>Ask {bot.name} to make a Markdown or text file. Each version stays in its chat.</p>
          )}
          {files.map(({ file, count }) => {
            const title = local.chats.find((item) => item.id === file.chatId)?.title || "Main chat";
            return (
              <button key={file.id} className="work-row" onClick={() => actions.file(file)}>
                <FileText />
                <span>
                  <strong className="truncate">{file.document.name}</strong>
                  <small className="truncate">
                    {count === 1 ? "1 version" : count + " versions"} · {title}
                  </small>
                </span>
                <ChevronRight />
              </button>
            );
          })}
        </section>
        <section>
          <button className="work-row" onClick={actions.bookmarks}>
            <Bookmark />
            <span>Saved replies</span>
            {saved}
            <ChevronRight />
          </button>
          <button className="work-row" onClick={threads}>
            <Monitor />
            <span>T3 threads</span>
            {linked}
            <ChevronRight />
          </button>
        </section>
      </div>
    </section>
  );
}
