import { useRef, useState } from "react";
import {
  ArrowUp,
  CodeXml,
  FilePenLine,
  GitBranch,
  Link2,
  MessageCircle,
  Paperclip,
  Plus,
  Square,
  X,
} from "lucide-react";
import { engineNames, type Engine } from "../engine.ts";
import { readBrief, type Brief } from "../brief.ts";
import { activeChat } from "../chats.ts";
import type { Bot, Link, Snapshot } from "../domain.ts";
import { isWorking } from "../t3/thread.ts";
import { ModelButton } from "./ChatModel.tsx";
import { Avatar } from "./Avatar.tsx";
import type { ChatActions } from "./Conversation.tsx";
import { errorMessage, IconButton, run } from "./shared.tsx";

export interface Draft {
  text: string;
  brief?: Brief;
  mode?: "draft" | "private";
  requestId?: string;
  destination?: Engine | "ollama";
}

interface Props {
  bot: Bot;
  link?: Link;
  state: Snapshot;
  actions: ChatActions;
  draft: Draft;
  update: (patch: Partial<Draft>, restore?: boolean) => void;
}

export function Composer({ bot, link, state, actions, draft, update }: Props) {
  const [menu, setMenu] = useState(false);
  const [sending, setSending] = useState(false);
  const [reading, setReading] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const chatId = activeChat(state.local, bot.id)?.id;
  const { text, brief, mode, requestId } = draft;
  const destination = bot.subscription?.engine ?? "ollama";
  const changed = !link && draft.destination && draft.destination !== destination;
  const recipient = bot.subscription ? engineNames[bot.subscription.engine] : "Ollama";
  const feed = link && state.feeds[link.id];
  const thread = feed?.thread;
  const disabled =
    !!link &&
    (!thread ||
      !state.host.canWrite ||
      !!feed?.error ||
      thread.readOnly ||
      thread.archived ||
      thread.pendingRequestCount > 0);
  const answering = !link && state.replies[chatId ?? bot.id] !== undefined;
  const working = thread?.activeRunId && isWorking(thread.status);
  const label = link ? "Message T3" : mode === "draft" ? "Draft task" : "Message " + bot.name;

  async function submit() {
    if (changed || disabled || reading || sending || answering || !text.trim()) return;
    input.current?.focus();
    actions.warn("");
    setSending(true);
    const clear = { text: "", brief: undefined, requestId: undefined, mode: undefined };
    try {
      if (link) {
        const id = requestId ?? crypto.randomUUID();
        update({ requestId: id });
        await run({ type: "send", linkId: link.id, message: text, requestId: id });
        update(clear);
      } else {
        update(clear);
        await run({
          type: "message",
          botId: bot.id,
          chatId,
          text,
          brief,
          subscription: bot.subscription,
          intent: mode ?? "chat",
        });
      }
    } catch (error) {
      if (!link) update(draft, true);
      actions.warn(errorMessage(error));
    } finally {
      setSending(false);
    }
  }

  function stop() {
    const command =
      link && thread?.activeRunId
        ? run({ type: "interrupt", linkId: link.id, runId: thread.activeRunId })
        : run({ type: "cancelReply", botId: bot.id, chatId });
    void command.catch((error) => actions.warn(errorMessage(error)));
  }

  function pickFile() {
    setMenu(false);
    file.current?.click();
  }

  function select(next: Draft["mode"]) {
    setMenu(false);
    update({ mode: next });
    input.current?.focus();
  }

  async function attach(chosen: File) {
    actions.warn("");
    setReading(true);
    try {
      const brief = await readBrief(chosen);
      update({ brief, mode: undefined });
      input.current?.focus();
    } catch (error) {
      actions.warn(errorMessage(error));
    } finally {
      setReading(false);
    }
  }

  return (
    <footer className="composer-area page-width">
      {link && thread && (
        <div className="composer-meta">
          <span className="truncate">
            <GitBranch />
            {thread.branch || "Project folder"} · {thread.model}
          </span>
          <span>
            {thread.readOnly || !state.host.canWrite
              ? "Read only"
              : thread.runtimeMode === "approval-required"
                ? "Supervised"
                : thread.runtimeMode}
          </span>
        </div>
      )}
      {mode && (
        <button className="draft-chip" onClick={() => select(undefined)}>
          {mode === "draft" ? (
            <>
              <FilePenLine />
              Draft a T3 task
            </>
          ) : (
            <>
              <MessageCircle />
              Just chat
            </>
          )}
          <X />
        </button>
      )}
      {changed && (
        <div className="draft-change">
          <span>
            This draft started with{" "}
            {draft.destination === "ollama" ? "Ollama" : engineNames[draft.destination!]}.
          </span>
          <button onClick={() => update({ destination })}>Use draft with {recipient}</button>
        </div>
      )}
      {brief && (
        <button
          aria-label="Remove attachment"
          className="draft-chip"
          onClick={() => update({ brief: undefined })}
        >
          <Paperclip />
          <span className="truncate">{brief.name}</span> ·{" "}
          {changed ? "Review" : bot.subscription ? recipient : "Local only"} <X />
        </button>
      )}
      <div className="composer">
        {!link && (
          <div
            className="plus-menu"
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setMenu(false);
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                if (!menu) return;
                event.stopPropagation();
                setMenu(false);
                event.currentTarget.querySelector("button")?.focus();
              }
            }}
          >
            <input
              id="chat-file"
              ref={file}
              hidden
              type="file"
              accept=".txt,.md,.csv"
              aria-label="Attach text file"
              onChange={(event) => {
                const chosen = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (chosen) void attach(chosen);
              }}
            />
            <IconButton title="Chat actions" onClick={() => setMenu(!menu)}>
              <Plus />
            </IconButton>
            {menu && (
              <div className="popup">
                <button disabled={reading} onClick={pickFile}>
                  <Paperclip />
                  {brief ? "Replace text file" : "Attach text file"}
                </button>
                <button onClick={() => select(mode === "private" ? undefined : "private")}>
                  <MessageCircle />
                  {mode === "private" ? "Allow suggestions" : "Just chat"}
                </button>
                {!brief && (
                  <>
                    <button onClick={() => select(mode === "draft" ? undefined : "draft")}>
                      <FilePenLine />
                      {mode === "draft" ? "Return to chat" : "Draft a T3 task"}
                    </button>
                    <button
                      onClick={() => {
                        setMenu(false);
                        actions.task({ message: text }, true);
                      }}
                    >
                      <CodeXml />
                      New T3 task
                    </button>
                  </>
                )}
                <button
                  onClick={() => {
                    setMenu(false);
                    actions.attach();
                  }}
                >
                  <Link2 />
                  Link a thread
                </button>
                <button onClick={actions.profile}>
                  <Avatar face={bot.avatar} size={17} />
                  Bot settings
                </button>
              </div>
            )}
          </div>
        )}
        <textarea
          id={link ? undefined : "chat-input"}
          ref={input}
          aria-label={label}
          value={text}
          rows={1}
          disabled={disabled}
          readOnly={!!link && sending}
          maxLength={link ? 120000 : 32000}
          placeholder={
            disabled
              ? !thread || feed?.error
                ? "Waiting for T3…"
                : thread.pendingRequestCount
                  ? "Answer the request above"
                  : "This thread is read-only"
              : brief
                ? "Ask about this file…"
                : mode === "draft"
                  ? "Describe a task to review…"
                  : label + "…"
          }
          onChange={(event) => update({ text: event.target.value, requestId: undefined })}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            void submit();
          }}
        />
        {(answering || (working && state.host.canWrite && !thread?.readOnly)) && (
          <IconButton title={link ? "Stop run" : "Stop reply"} onClick={stop} className="stop">
            <Square fill="currentColor" size={12} />
          </IconButton>
        )}
        {!answering && (
          <button
            className="send"
            data-tip={label}
            aria-label={label}
            disabled={!!changed || sending || reading || !!disabled || !text.trim()}
            onClick={() => void submit()}
          >
            <ArrowUp />
          </button>
        )}
      </div>
      {!link && (
        <div className="chat-tools">
          <ModelButton bot={bot} open={actions.model} />
        </div>
      )}
      {link && <div className="composer-note">Replies go to this T3 thread</div>}
      {mode === "draft" && (
        <div className="composer-note">Only this message is used for the draft</div>
      )}
    </footer>
  );
}
