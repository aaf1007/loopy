import { memo, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import gfm from "remark-gfm";
import {
  ArrowDown,
  ArrowUpRight,
  Bookmark,
  BookmarkCheck,
  Check,
  ChevronRight,
  CodeXml,
  FileText,
  Copy,
  Monitor,
  Paperclip,
  LockKeyhole,
  RefreshCw,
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
import { isFileMessage, type FileMessage } from "../documents.ts";
import { activeChat, inChat } from "../chats.ts";
import { engineNames } from "../engine.ts";
import { isWorking, threadState } from "../t3/thread.ts";
import { Question } from "./Question.tsx";
import { clock, Dialog, errorMessage, IconButton, run } from "./shared.tsx";

export interface ChatActions {
  task: (draft?: Partial<Proposal>, clearComposer?: boolean, proposalId?: string) => void;
  newChat: () => void;
  openChat: (botId: string, chatId?: string) => void;
  attach: () => void;
  connect: () => void;
  profile: () => void;
  model: () => void;
  subscription: () => void;
  bookmarks: () => void;
  file: (file: FileMessage) => void;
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
export const RichText = memo(function RichText({ text }: { text: string }) {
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
  bookmark,
}: {
  text: string;
  mine: boolean;
  date?: string | number;
  children?: ReactNode;
  raw?: boolean;
  task?: () => void;
  bookmark?: ReactNode;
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
          {bookmark}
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

function Request({
  feed,
  link,
  state,
  actions,
}: {
  feed: Feed;
  link: Link;
  state: Snapshot;
  actions: ChatActions;
}) {
  const { thread, question } = feed;
  if (!thread?.pendingRequestCount || feed.error) return null;
  if (question && state.host.canWrite && !thread.readOnly)
    return (
      <Question
        key={question.requestId}
        pending={question}
        submit={(answers) =>
          run({ type: "answer", linkId: link.id, requestId: question.requestId, answers })
        }
      />
    );
  return (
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
          Open in T3 <ArrowUpRight />
        </button>
      )}
    </div>
  );
}

function TaskUpdate({
  link,
  state,
  actions,
}: {
  link: Link;
  state: Snapshot;
  actions: ChatActions;
}) {
  const feed = state.feeds[link.id];
  const thread = feed?.thread;
  const title = thread?.title ?? link.title;
  const connected = state.host.state === "connected";
  const selected = link.id === state.local.selectedLink;
  const preview =
    feed?.preview && !feed.error && !thread?.pendingRequestCount && thread?.status !== "rolled_back"
      ? feed.preview
      : "";
  const working = thread && !feed?.error && !thread.pendingRequestCount && isWorking(thread.status);
  return (
    <article className="task-update">
      {preview ? (
        <Bubble mine={false} text={preview} date={link.delivery?.at}>
          {feed?.previewTruncated && !selected && (
            <button className="expand" onClick={() => actions.choose(link.botId, link.id)}>
              Read full reply <ChevronRight />
            </button>
          )}
        </Bubble>
      ) : (
        working && <Bubble mine={false} text="T3 is working on it. I’ll keep you posted here." />
      )}
      <div className="receipt">
        <button
          className="task-link"
          aria-label={"View thread · " + title}
          onClick={() => actions.choose(link.botId, link.id)}
        >
          {connected ? <Status feed={feed} /> : <span>Offline</span>}
          <span className="truncate">
            <b>{link.project}</b> · {title}
          </span>
          <ChevronRight />
        </button>
        {!connected && (
          <button className="inline-action" onClick={actions.connect}>
            Reconnect
          </button>
        )}
      </div>
      {feed?.error && <p role="alert">{feed.error}</p>}
      {feed && !selected && <Request feed={feed} state={state} link={link} actions={actions} />}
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

const starters: Record<string, [label: string, prompt: string, greeting: string]> = {
  loopy: [
    "Plan my day",
    "Help me plan my day. I need to ",
    "What’s on your plate today? Send me a rough list and I’ll help you prioritize.",
  ],
  bolt: [
    "Fix a bug",
    "Fix the bug where ",
    "What are you building? I can turn a bug report into a task for you to review before it goes to T3.",
  ],
  scout: [
    "Plan a trip",
    "Help me plan a day in ",
    "Where are you headed? I can turn your trip notes into an itinerary you can save.",
  ],
  clover: [
    "Quiz me",
    "Quiz me on ",
    "What are you studying? I’ll quiz you one question at a time.",
  ],
};

function Welcome({
  bot,
  model,
  start,
}: {
  bot: Bot;
  model: () => void;
  start?: (text: string) => void;
}) {
  const [label, text, greeting] = starters[bot.id] ?? [
    "Brainstorm",
    "Give me three ideas for ",
    "Hi, I’m " + bot.name + ". What can I help you with today?",
  ];
  return (
    <div className="welcome">
      <Bubble mine={false} text={greeting} raw />
      {start && (
        <div className="suggestions">
          {!bot.subscription && !bot.model && (
            <button className="review" onClick={model}>
              Use ChatGPT or Claude
            </button>
          )}
          <button onClick={() => start(text)}>{label}</button>
          <button onClick={() => start("Remember that ")}>Remember something</button>
          <button onClick={() => document.getElementById("chat-file")?.click()}>
            <Paperclip />
            Attach a file
          </button>
        </div>
      )}
    </div>
  );
}

function dateLabel(timestamp: number) {
  const date = new Date(timestamp);
  return (date.toDateString() === new Date().toDateString() ? "Today, " : "") + clock(timestamp);
}

function BookmarkButton({ message, actions }: { message: PrivateMessage; actions: ChatActions }) {
  return (
    <IconButton
      title={message.saved ? "Remove from saved replies" : "Save reply"}
      onClick={() => {
        void run({
          type: "bookmark",
          messageId: message.id,
          botId: message.botId,
          chatId: message.chatId,
          saved: !message.saved,
        }).catch((error) => actions.warn(errorMessage(error)));
      }}
    >
      {message.saved ? <BookmarkCheck /> : <Bookmark />}
    </IconButton>
  );
}

export function FileCard({ file, open }: { file: FileMessage; open: (file: FileMessage) => void }) {
  const { name, text } = file.document;
  const words = text.trim().split(/\s+/).length;
  return (
    <button className="file-card" onClick={() => open(file)} aria-label={"Open " + name}>
      <FileText />
      <span>
        <strong className="truncate">{name}</strong>
        <small>
          {name.toLowerCase().endsWith(".md") ? "Markdown" : "Text"} · {words}{" "}
          {words === 1 ? "word" : "words"}
        </small>
      </span>
      <ChevronRight />
    </button>
  );
}

export function SavedReplies({
  state,
  bot,
  actions,
  close,
}: {
  state: Snapshot;
  bot: Bot;
  actions: ChatActions;
  close: () => void;
}) {
  const saved = state.local.messages
    .filter((item) => item.botId === bot.id && item.saved)
    .reverse();
  return (
    <Dialog title={"Saved replies · " + bot.name} close={close}>
      {!saved.length && (
        <p className="muted">
          Use the bookmark beside a reply to keep it here. Saved replies stay with this bot on your
          Mac.
        </p>
      )}
      {saved.map((item) => {
        const source = state.local.chats.find((chat) => chat.id === item.chatId);
        return (
          <article className="saved-reply" key={item.id}>
            <div className="between">
              <button
                className="inline-action"
                onClick={() => {
                  actions.openChat(item.botId, item.chatId);
                  close();
                }}
              >
                <span className="truncate">{source?.title || "Main chat"}</span>
                <ChevronRight />
              </button>
              <BookmarkButton message={item} actions={actions} />
            </div>
            <RichText text={item.text} />
            {isFileMessage(item) && <FileCard file={item} open={actions.file} />}
          </article>
        );
      })}
    </Dialog>
  );
}

function LocalMessage({
  message,
  actions,
  interrupted,
}: {
  message: PrivateMessage;
  actions: ChatActions;
  interrupted: boolean;
}) {
  const [viewing, setViewing] = useState(false);
  return (
    <div className="local-message">
      <Bubble
        text={message.text}
        mine={message.role === "user"}
        date={message.createdAt}
        task={message.proposal ? undefined : () => actions.task({ message: message.text })}
        bookmark={
          message.role === "assistant" &&
          !message.proposal &&
          !message.memory && <BookmarkButton message={message} actions={actions} />
        }
      />
      {isFileMessage(message) && <FileCard file={message} open={actions.file} />}
      {message.brief && (
        <button className="file-label" onClick={() => setViewing(true)}>
          <Paperclip />
          <span className="truncate">{message.brief.name}</span>
        </button>
      )}
      {interrupted && <span className="file-label">No reply · Excluded from later messages</span>}
      {viewing && message.brief && (
        <Dialog title={message.brief.name} close={() => setViewing(false)}>
          <pre className="file-text">{message.brief.text}</pre>
        </Dialog>
      )}
      {message.saved && (
        <button className="inline-action memory-link" onClick={actions.bookmarks}>
          <BookmarkCheck />
          Saved
        </button>
      )}
      {message.memory && (
        <button className="inline-action memory-link" onClick={actions.profile}>
          Edit memory
        </button>
      )}
      {message.proposal && (
        <div className="suggestions draft-card">
          <button
            className="review"
            onClick={() => actions.task(message.proposal, false, message.id)}
          >
            <Monitor />
            Review task
            <ChevronRight />
          </button>
          <button
            onClick={() =>
              void run({
                type: "dismissProposal",
                botId: message.botId,
                chatId: message.chatId,
                proposalId: message.id,
              }).catch((error) => actions.warn(errorMessage(error)))
            }
          >
            Dismiss
          </button>
        </div>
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
          onClick={() =>
            void run({ type: "refresh", linkId: link.id }).catch((error) =>
              actions.warn(errorMessage(error)),
            )
          }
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
      <Request feed={feed} state={state} actions={actions} link={link} />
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
  start,
  state,
  actions,
}: {
  bot: Bot;
  link?: Link;
  start?: (text: string) => void;
  state: Snapshot;
  actions: ChatActions;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const [openedAt] = useState(Date.now);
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
  const lastReply = messages.findLast(
    (item) => item.role === "assistant" && !item.memory && !item.proposal,
  );
  const eventTime = (item: Link | PrivateMessage | PendingLaunch) =>
    "threadId" in item && item.delivery ? item.delivery.at : item.createdAt;
  const events = [...messages, ...state.local.links.filter(belongs), ...pending].sort(
    (a, b) => eventTime(a) - eventTime(b),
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
        <div className="page-width flow">
          {!link && (
            <p className="center-note">{dateLabel(events[0] ? eventTime(events[0]) : openedAt)}</p>
          )}
          {link ? (
            <ThreadChat link={link} feed={feed} state={state} actions={actions} />
          ) : empty ? (
            <Welcome bot={bot} model={actions.subscription} start={start} />
          ) : (
            <>
              {events.map((item) =>
                "role" in item ? (
                  <LocalMessage
                    key={item.id}
                    message={item}
                    actions={actions}
                    interrupted={
                      !!item.unanswered && (reply === undefined || item !== messages.at(-1))
                    }
                  />
                ) : "task" in item ? (
                  <PendingCard
                    key={item.id}
                    entry={item}
                    busy={state.sending.includes(item.id)}
                    actions={actions}
                  />
                ) : (
                  <TaskUpdate key={item.id} link={item} actions={actions} state={state} />
                ),
              )}
              {reply === undefined &&
                lastReply &&
                lastReply.engine !== bot.subscription?.engine && (
                  <p className="center-note">
                    {bot.subscription ? engineNames[bot.subscription.engine] : "Ollama"} won’t
                    receive your earlier{" "}
                    {lastReply.engine ? engineNames[lastReply.engine] : "Ollama"} messages.
                  </p>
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
