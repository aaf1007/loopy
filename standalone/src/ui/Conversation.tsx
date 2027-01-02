import { memo, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import gfm from "remark-gfm";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronRight,
  CodeXml,
  Copy,
  FilePenLine,
  GitBranch,
  Link2,
  LockKeyhole,
  MessageCircle,
  Plus,
  RefreshCw,
  Square,
  X,
} from "lucide-react";
import type {
  Bot,
  Feed,
  Link,
  PendingLaunch,
  PrivateMessage,
  Proposal,
  Snapshot,
} from "../domain.ts";
import { activeChat, inChat } from "../chats.ts";
import { isWorking, threadState } from "../t3/thread.ts";
import { Avatar } from "./Avatar.tsx";
import { Question } from "./Question.tsx";
import { clock, errorMessage, IconButton, run } from "./shared.tsx";

export interface ChatActions {
  task: (draft?: Partial<Proposal>, clearComposer?: boolean, proposalId?: string) => void;
  newChat: () => void;
  openChat: (botId: string, chatId?: string) => void;
  attach: () => void;
  connect: () => void;
  profile: () => void;
  choose: (botId: string, linkId: string | null) => void;
  warn: (message: string) => void;
  confirm: (message: string, action: () => Promise<void>, label: string) => void;
}
export function Status({ feed }: { feed?: Feed }) {
  const thread = feed?.thread;
  const label = feed?.error ? "Unavailable" : thread ? threadState(thread) : "Checking";
  const tone =
    feed?.error || thread?.status === "failed"
      ? "bad"
      : thread?.pendingRequestCount
        ? "decision"
        : thread && isWorking(thread.status)
          ? "working"
          : thread?.status === "completed"
            ? "done"
            : "";
  return (
    <span className={"status " + tone}>
      <i />
      {label}
    </span>
  );
}

const components: Components = {
  img: ({ alt }) => <span>{alt || "Image"}</span>,
  a: ({ children, href }) => (
    <span className="link-text">
      {children}
      {href && href !== String(children) ? " (" + href + ")" : ""}
    </span>
  ),
};
const RichText = memo(function RichText({ text }: { text: string }) {
  return (
    <div className="prose">
      <Markdown remarkPlugins={[gfm]} skipHtml components={components}>
        {text}
      </Markdown>
    </div>
  );
});

function Bubble({
  text,
  mine,
  date,
  children,
  raw,
  task,
}: {
  text: string;
  mine: boolean;
  date?: string | number;
  children?: ReactNode;
  raw?: boolean;
  task?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className={"row" + (mine ? " mine" : "")}>
      <article className="bubble" aria-label={date ? clock(date) : undefined}>
        {raw || mine ? <div className="plain">{text}</div> : <RichText text={text} />}
        {children}
      </article>
      {text && (
        <div className="message-tools">
          <button
            className="copy"
            aria-label={copied ? "Copied" : "Copy message"}
            data-tip={copied ? "Copied" : "Copy message"}
            onClick={() =>
              void navigator.clipboard.writeText(text).then(
                () => setCopied(true),
                () => setCopied(false),
              )
            }
            onBlur={() => setCopied(false)}
            onMouseLeave={() => setCopied(false)}
          >
            {copied ? <Check /> : <Copy />}
          </button>
          {task && (
            <IconButton title="Use message in a T3 task" onClick={task}>
              <CodeXml />
            </IconButton>
          )}
          {date && <time>{clock(date)}</time>}
        </div>
      )}
    </div>
  );
}

export function TaskCard({
  link,
  state,
  actions,
}: {
  link: Link;
  state: Snapshot;
  actions: ChatActions;
}) {
  const feed = state.feeds[link.id];
  const title = feed?.thread?.title ?? link.title;
  const connected = state.host.state === "connected";
  return (
    <article className="task-card">
      <div className="between">
        <span className="project-name truncate">
          <CodeXml />
          {link.project}
        </span>
        {connected ? <Status feed={feed} /> : <span className="muted">Offline</span>}
      </div>
      <button className="card-title" onClick={() => actions.choose(link.botId, link.id)}>
        <strong>{title}</strong>
        <ChevronRight />
      </button>
      {feed?.thread && (
        <p className="detail truncate">
          {feed.thread.model}
          {feed.thread.worktreePath ? " · Separate worktree" : " · Project folder"}
        </p>
      )}
      {feed?.preview && <p className="preview">{feed.preview}</p>}
      {feed?.error && <p role="alert">{feed.error}</p>}
      <div className="card-actions">
        <button className="secondary" onClick={() => actions.choose(link.botId, link.id)}>
          View thread
        </button>
        {feed?.openURL && (
          <button
            className="inline-action"
            onClick={() =>
              void run({ type: "open", linkId: link.id }).catch((error) =>
                actions.warn(errorMessage(error)),
              )
            }
          >
            Open in T3
            <ArrowUpRight />
          </button>
        )}
        {!connected && (
          <button className="inline-action" onClick={actions.connect}>
            Reconnect
          </button>
        )}
      </div>
    </article>
  );
}

function PendingCard({
  entry,
  busy,
  actions,
}: {
  entry: PendingLaunch;
  busy: boolean;
  actions: ChatActions;
}) {
  return (
    <article className="task-card">
      <div className="detail">
        <CodeXml />
        {entry.project} · {busy ? "Starting…" : "Unconfirmed"}
      </div>
      <strong>{entry.task.title}</strong>
      {!busy && (
        <>
          <p className="hint">T3 may have started this task. Check before launching it again.</p>
          <div className="card-actions">
            <button
              className="secondary"
              onClick={() =>
                void run({ type: "recover", requestId: entry.id }).catch((error) =>
                  actions.warn(errorMessage(error)),
                )
              }
            >
              Check T3
            </button>
            <button
              className="inline-action"
              onClick={() =>
                actions.confirm(
                  "This removes the pending request here. Any task in T3 will keep running.",
                  () => run({ type: "forgetPending", requestId: entry.id }),
                  "Dismiss",
                )
              }
            >
              Dismiss
            </button>
          </div>
        </>
      )}
    </article>
  );
}

function Welcome({
  bot,
  connected,
  actions,
}: {
  bot: Bot;
  connected: boolean;
  actions: ChatActions;
}) {
  return (
    <div className="welcome">
      <Avatar face={bot.avatar} size={64} />
      <h1>{bot.id === "loopy" ? "Hi, I’m " + bot.name + "." : "Work with " + bot.name}</h1>
      <p>
        {bot.model
          ? "Chat privately on this Mac or hand a coding task to T3."
          : connected
            ? "Give me a coding task or pick up a thread from T3."
            : "Start a coding task in T3 or chat with a model on this Mac."}
      </p>
      <div className="welcome-actions">
        <button className="primary" onClick={connected ? () => actions.task() : actions.connect}>
          <CodeXml />
          {connected ? "New T3 task" : "Connect T3"}
        </button>
        {bot.model || connected ? (
          <button className="secondary" onClick={connected ? actions.attach : actions.profile}>
            {connected ? <Link2 /> : <MessageCircle />}
            {connected ? "Link a thread" : "Bot settings"}
          </button>
        ) : (
          <button className="secondary" onClick={actions.profile}>
            <MessageCircle />
            Set up private chat
          </button>
        )}
      </div>
    </div>
  );
}

function LocalMessage({ message, actions }: { message: PrivateMessage; actions: ChatActions }) {
  return (
    <div className="local-message">
      <Bubble
        text={message.text}
        mine={message.role === "user"}
        date={message.createdAt}
        task={message.proposal ? undefined : () => actions.task({ message: message.text })}
      />
      {message.proposal && (
        <article className="task-card draft-card">
          <div className="detail">
            <FilePenLine />
            Draft · Only on this Mac
          </div>
          <strong>{message.proposal.title}</strong>
          <p className="preview">{message.proposal.message}</p>
          <div className="card-actions">
            <button
              className="secondary"
              onClick={() => actions.task(message.proposal, false, message.id)}
            >
              Review task
              <ChevronRight />
            </button>
          </div>
        </article>
      )}
    </div>
  );
}

function ThreadChat({
  feed,
  state,
  link,
  actions,
}: {
  feed?: Feed;
  state: Snapshot;
  link: Link;
  actions: ChatActions;
}) {
  const [loading, setLoading] = useState(false);
  const thread = feed?.thread;
  if (!feed)
    return (
      <div className="waiting">
        <p>
          {state.host.state === "offline"
            ? "T3 is offline. Loopy will reconnect automatically."
            : state.host.state === "connecting"
              ? "Reconnecting to T3…"
              : "Connect to T3 to load this thread."}
        </p>
        <button className="secondary" onClick={actions.connect}>
          T3 connection
        </button>
      </div>
    );
  if (feed.error)
    return (
      <div className="waiting">
        <p role="alert">{feed.error}</p>
        <button
          className="secondary"
          onClick={() => void run({ type: "refresh", linkId: link.id })}
        >
          <RefreshCw />
          Retry
        </button>
      </div>
    );
  if (!thread) return <div className="waiting">Loading conversation…</div>;
  const more = async (itemId?: string) => {
    setLoading(true);
    try {
      await run(
        itemId
          ? { type: "moreText", linkId: link.id, itemId }
          : { type: "earlier", linkId: link.id },
      );
    } catch (error) {
      actions.warn(errorMessage(error));
    } finally {
      setLoading(false);
    }
  };
  return (
    <>
      {feed.earlier && (
        <button className="earlier" disabled={loading} onClick={() => void more()}>
          Load earlier messages
        </button>
      )}
      {feed.messages.map((item) => (
        <Bubble
          key={item.itemId}
          text={item.text ?? ""}
          mine={item.type === "user_message"}
          date={item.updatedAt}
        >
          {item.textTruncated && (
            <button className="expand" disabled={loading} onClick={() => void more(item.itemId)}>
              Show more
            </button>
          )}
        </Bubble>
      ))}
      {!feed.messages.length && !isWorking(thread.status) && (
        <p className="center-note">No messages yet.</p>
      )}
      {thread.pendingRequestCount > 0 &&
        (feed.question && state.host.canWrite && !thread.readOnly ? (
          <Question
            key={feed.question.requestId}
            pending={feed.question}
            submit={(answers) =>
              run({ type: "answer", linkId: link.id, requestId: feed.question!.requestId, answers })
            }
          />
        ) : (
          <div className="notice pending-approval">
            <LockKeyhole />
            <div>
              <strong>
                {thread.pendingQuestionRequestIds?.length
                  ? "A question is waiting"
                  : "T3 needs your approval"}
              </strong>
              <p>Open the thread in T3 to review and respond.</p>
            </div>
            {feed.openURL && (
              <button
                className="secondary"
                onClick={() =>
                  void run({ type: "open", linkId: link.id }).catch((error) =>
                    actions.warn(errorMessage(error)),
                  )
                }
              >
                Open in T3
                <ArrowUpRight />
              </button>
            )}
          </div>
        ))}
      {isWorking(thread.status) && !thread.pendingRequestCount && (
        <p className="progress-line">
          <Status feed={feed} />
        </p>
      )}
      {thread.status === "failed" && (
        <p className="hint">The run failed. Open T3 for the error and changes.</p>
      )}
    </>
  );
}

export function Conversation({
  bot,
  link,
  state,
  actions,
}: {
  bot: Bot;
  link?: Link;
  state: Snapshot;
  actions: ChatActions;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const bottom = useRef(true);
  const [jump, setJump] = useState(false);
  const feed = link && state.feeds[link.id];
  const chatId = activeChat(state.local, bot.id)?.id;
  const reply = state.replies[chatId ?? bot.id];
  const belongs = inChat(bot.id, chatId);
  const pending = state.local.pending.filter(belongs);
  const messages = state.local.messages.filter(
    (item) => belongs(item) && !pending.some((entry) => entry.proposalId === item.id),
  );
  const events = [...messages, ...state.local.links.filter(belongs), ...pending].sort(
    (a, b) => a.createdAt - b.createdAt,
  );
  const empty = !link && !events.length && reply === undefined;

  useLayoutEffect(() => {
    const area = scroll.current;
    if (!area) return;
    const follow = () => {
      if (bottom.current) area.scrollTop = area.scrollHeight;
    };
    const observer = new ResizeObserver(follow);
    observer.observe(area);
    observer.observe(area.firstElementChild!);
    follow();
    return () => observer.disconnect();
  }, []);

  return (
    <div className="timeline-wrap">
      <div
        className="timeline"
        ref={scroll}
        onScroll={(event) => {
          const area = event.currentTarget;
          bottom.current = area.scrollHeight - area.clientHeight - area.scrollTop < 64;
          setJump(!bottom.current);
        }}
      >
        <div className={"page-width flow" + (empty ? " centered" : "")}>
          {link ? (
            <ThreadChat link={link} feed={feed} state={state} actions={actions} />
          ) : empty ? (
            <Welcome bot={bot} actions={actions} connected={state.host.state === "connected"} />
          ) : (
            <>
              <p className="center-note">
                {messages.length ? (
                  <>
                    <LockKeyhole />
                    Private chat
                  </>
                ) : (
                  <>
                    <CodeXml />
                    T3 tasks
                  </>
                )}{" "}
                · {clock(events[0]!.createdAt)}
              </p>
              {events.map((item) =>
                "role" in item ? (
                  <LocalMessage key={item.id} message={item} actions={actions} />
                ) : "task" in item ? (
                  <PendingCard
                    key={item.id}
                    entry={item}
                    busy={state.sending.includes(item.id)}
                    actions={actions}
                  />
                ) : (
                  <TaskCard key={item.id} link={item} actions={actions} state={state} />
                ),
              )}
              {reply !== undefined && <Bubble text={reply || "Thinking…"} raw mine={false} />}
            </>
          )}
        </div>
      </div>
      {jump && (
        <IconButton
          title="Jump to latest"
          className="jump"
          onClick={() => {
            if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
          }}
        >
          <ArrowDown />
        </IconButton>
      )}
    </div>
  );
}

export function Composer({
  bot,
  link,
  state,
  actions,
  text,
  setText,
}: {
  bot: Bot;
  link?: Link;
  state: Snapshot;
  actions: ChatActions;
  text: string;
  setText: (text: string) => void;
}) {
  const [menu, setMenu] = useState(false);
  const [draft, setDraft] = useState(false);
  const [sending, setSending] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const request = useRef<{ text: string; id: string } | null>(null);
  const feed = link && state.feeds[link.id];
  const thread = feed?.thread;
  const disabled =
    link &&
    (!thread ||
      !state.host.canWrite ||
      !!feed?.error ||
      thread.readOnly ||
      thread.archived ||
      thread.pendingRequestCount > 0);
  const chatId = activeChat(state.local, bot.id)?.id;
  const answering = !link && state.replies[chatId ?? bot.id] !== undefined;
  const working = !!thread?.activeRunId && isWorking(thread.status);
  const preparing = !link && draft;
  const label = link ? "Message T3" : draft ? "Draft task" : "Message " + bot.name;
  const submit = async () => {
    if (disabled || sending || answering || !text.trim()) return;
    setSending(true);
    if (request.current?.text !== text) request.current = { text, id: crypto.randomUUID() };
    try {
      if (!link) setText("");
      await run(
        link
          ? { type: "send", linkId: link.id, message: text, requestId: request.current.id }
          : { type: "message", botId: bot.id, chatId, text, intent: draft ? "draft" : "chat" },
      );
      if (link) setText("");
      setDraft(false);
      request.current = null;
    } catch (error) {
      actions.warn(errorMessage(error));
    } finally {
      setSending(false);
      input.current?.focus();
    }
  };

  function stop() {
    const command =
      link && thread?.activeRunId
        ? run({ type: "interrupt", linkId: link.id, runId: thread.activeRunId })
        : run({ type: "cancelReply", botId: bot.id, chatId });
    void command.catch((error) => actions.warn(errorMessage(error)));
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
      {draft && bot.model && (
        <button className="draft-chip" onClick={() => setDraft(false)}>
          <FilePenLine />
          Draft a T3 task
          <X />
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
              if (event.key === "Escape") setMenu(false);
            }}
          >
            <IconButton title="Chat actions" onClick={() => setMenu((open) => !open)}>
              <Plus />
            </IconButton>
            {menu && (
              <div className="popup" onClick={() => setMenu(false)}>
                {bot.model && (
                  <button
                    onClick={() => {
                      setDraft(!draft);
                      input.current?.focus();
                    }}
                  >
                    <FilePenLine />
                    {draft ? "Return to chat" : "Draft a coding task"}
                  </button>
                )}
                <button onClick={() => actions.task({ message: text }, true)}>
                  <CodeXml />
                  New T3 task
                </button>
                <button onClick={actions.attach}>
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
          ref={input}
          aria-label={label}
          value={text}
          rows={1}
          disabled={!!disabled}
          readOnly={!!link && sending}
          maxLength={link ? 120000 : 32000}
          placeholder={
            disabled
              ? !thread || feed?.error
                ? "Waiting for T3…"
                : thread.pendingRequestCount
                  ? "Review the pending request above"
                  : "This thread is read-only"
              : preparing
                ? "Describe a task for T3…"
                : label + "…"
          }
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            void submit();
          }}
        />
        {!link && bot.model && !draft && (
          <IconButton
            className="task-icon"
            title="Draft a T3 task"
            onClick={() => {
              setDraft(true);
              input.current?.focus();
            }}
          >
            <CodeXml />
          </IconButton>
        )}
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
            disabled={sending || !!disabled || !text.trim()}
            onClick={() => void submit()}
          >
            <ArrowUp />
          </button>
        )}
      </div>
      <div className="composer-note">
        {link ? (
          "Replies go to this T3 thread"
        ) : draft ? (
          "Only this message is used for the draft"
        ) : (
          <>
            <LockKeyhole />
            {bot.model ? "Private · " + bot.model : "Private on this Mac"}
          </>
        )}
      </div>
    </footer>
  );
}
