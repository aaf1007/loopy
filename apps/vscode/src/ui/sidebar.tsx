import { Composer } from "./composer";
import { draftScope, type EditorState } from "../chatMessages";
import type { ChatAccess } from "../connection/chat";
import {
  ChevronDown,
  History,
  SquarePen,
  ShieldCheck,
  ArrowDown,
  Search,
  Unplug,
  MessageSquare,
  CircleDot,
} from "lucide-react";
import { memo, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { SidebarState, SidebarMessage } from "../bridge";
import type {
  ReadOnlyInlineRequestItem,
  ReadOnlyTimelineItem,
  ReadOnlyTimelineSnapshot,
  TimelineUpdatePatch,
} from "../threads/timeline";
import { applyTimelineUpdatePatch } from "../threads/applyPatch";
import { createFollowScrollState, reduceFollowScroll } from "../threads/followScroll";
import { Activity, groupActivity, OpenDiff } from "./activity";
import { Markdown, OpenFile } from "./markdown";
import { mount } from "./mount";
import "./fixture.css";
import "./live.css";
import "./composer.css";

interface Snapshot {
  editor: EditorState | null;
  access: ChatAccess;
  reset: number;
  state: SidebarState | null;
  timeline: ReadOnlyTimelineSnapshot | null;
  patch: TimelineUpdatePatch;
}
let current: Snapshot = {
  editor: null,
  access: { mode: "checking", providers: [] },
  reset: 0,
  state: null,
  timeline: null,
  patch: { kind: "noop" },
};
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function receive(message: SidebarMessage) {
  if (message.type === "access") {
    current = { ...current, access: message.access };
  } else if (message.type === "editor") {
    const clear =
      current.editor?.pending &&
      message.editor &&
      !message.editor.pending &&
      !message.editor.draft &&
      !message.editor.error;
    current = { ...current, editor: message.editor, reset: current.reset + (clear ? 1 : 0) };
  } else if (message.type === "sidebar") {
    const state = message.state;
    const keep =
      state.threadId === current.timeline?.threadId &&
      state.checkout === current.state?.checkout &&
      state.threadKind !== "deleted";
    current = {
      ...current,
      state,
      timeline: keep ? current.timeline : null,
      patch: { kind: "noop" },
    };
  } else {
    const timeline = applyTimelineUpdatePatch(current.timeline, message.update);
    if (!timeline || timeline.threadId !== current.state?.threadId) return;
    current = { ...current, timeline, patch: message.update };
  }
  for (const listener of listeners) listener();
}
const send = mount(Sidebar, receive);
const openDiff = (itemId: string, path: string) => send({ type: "diff", itemId, path });
const openFile = (href: string) => send({ type: "file", href });

function requestResult(item: ReadOnlyInlineRequestItem) {
  if (item.decision)
    return {
      accept: "Approved once",
      acceptForSession: "Approved for this session",
      acceptAlways: "Always approved",
      decline: "Declined",
      cancel: "Cancelled",
    }[item.decision];
  const answers = Object.values(item.answers ?? {})
    .flat()
    .filter((v) => typeof v === "string");
  return answers.join(" · ") || item.status;
}

const Item = memo(function Item({
  item,
  writable,
}: {
  item: ReadOnlyTimelineItem;
  writable: boolean;
}) {
  switch (item.kind) {
    case "user-message":
      return (
        <div className="prompt">
          <Markdown text={item.text} />
          {item.attachments.map((file) => (
            <div key={file.id}>{file.name}</div>
          ))}
        </div>
      );
    case "assistant-message":
      return <Markdown text={item.text} />;
    case "reasoning":
      return (
        <details>
          <summary>Reasoning</summary>
          <Markdown text={item.text} />
        </details>
      );
    case "tool-summary":
      return <Activity items={[item]} />;
    case "request":
      return (
        <aside>
          <strong>{item.title}</strong>
          <div>{item.detail}</div>
          {writable && (item.requestType === "approval" || item.requestType === "user_input")
            ? requestResult(item)
            : (item.respondHint ?? requestResult(item))}
        </aside>
      );
    case "notice":
      return <aside>{item.message}</aside>;
    case "proposed-plan":
      return <Markdown text={item.markdown} />;
    case "todo-list":
      return (
        <ul>
          {item.steps.map((step) => (
            <li key={step.id}>
              {step.text} · {step.status}
            </li>
          ))}
        </ul>
      );
  }
});

function Conversation({
  pinnedId,
  writable,
  timeline,
  patch,
}: {
  pinnedId: string | undefined;
  writable: boolean;
  timeline: ReadOnlyTimelineSnapshot;
  patch: TimelineUpdatePatch;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const follow = useRef(createFollowScrollState());
  const [jump, setJump] = useState(false);
  useLayoutEffect(() => {
    const box = scroll.current;
    if (!box) return;
    const next = reduceFollowScroll(follow.current, {
      type: "timeline-update",
      threadKey: timeline.threadId,
      patch,
    });
    follow.current = next.state;
    if (next.effect.scrollToBottom) box.scrollTop = box.scrollHeight;
    setJump(next.state.showJumpToLatest || !next.state.isAtBottom);
  }, [patch, timeline.threadId]);
  return (
    <>
      <div
        className="conversation"
        ref={scroll}
        onScroll={({ currentTarget: box }) => {
          const isAtBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 20;
          follow.current = reduceFollowScroll(follow.current, {
            type: "user-scroll",
            isAtBottom,
            anchorItemId: null,
          }).state;
          setJump(!isAtBottom);
        }}
      >
        {timeline.history.canLoadEarlier && (
          <button
            className="earlier"
            disabled={timeline.history.loading}
            onClick={() => send({ type: "earlier" })}
          >
            {timeline.history.loading ? "Loading…" : "Load earlier messages"}
          </button>
        )}
        {timeline.history.error && <p>Earlier messages could not be loaded.</p>}
        <OpenFile.Provider value={openFile}>
          <OpenDiff.Provider value={openDiff}>
            {groupActivity(timeline.items).map((row) =>
              Array.isArray(row) ? (
                <Activity key={row[0]?.id} items={row} />
              ) : row.kind === "request" && row.requestId === pinnedId ? null : (
                <Item item={row} key={row.id} writable={writable} />
              ),
            )}
          </OpenDiff.Provider>
        </OpenFile.Provider>
        {!writable &&
          timeline.pendingRequests
            .filter(
              (request) =>
                !timeline.items.some(
                  (item) => item.kind === "request" && item.requestId === request.requestId,
                ),
            )
            .map((request) => <aside key={request.requestId}>{request.respondHint}</aside>)}
        {timeline.isWorking && !timeline.pendingRequests.length && (
          <div className="tool">
            <CircleDot size={14} /> Working…
          </div>
        )}
      </div>
      {jump && (
        <button
          className="jump"
          onClick={() => {
            follow.current = reduceFollowScroll(follow.current, { type: "jump-to-latest" }).state;
            if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
            setJump(false);
          }}
        >
          <ArrowDown size={13} /> Jump to latest
        </button>
      )}
    </>
  );
}

const empty = {
  disconnected: "Connecting…",
  loading: "Loading threads…",
  "subscription-error": "Unable to load threads.",
  "no-threads": "No threads in this checkout yet.",
  "empty-workspace": "Open a local project.",
  "unsupported-workspace": "Open a local project.",
  "no-matching-project": "Open this folder as a project in Loopy desktop to see its threads here.",
  "ambiguous-checkout": "Choose a checkout to view its threads.",
  offline: "Offline",
  ready: "No matching threads",
};

const shortDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
function ThreadList({ state }: { state: SidebarState }) {
  const [query, setQuery] = useState("");
  const matching = state.threads.filter((row) =>
    row.title.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <section className="list">
      {state.choices.length === 1 && <div className="checkout">{state.choices[0]?.detail}</div>}
      {state.choices.length > 1 && (
        <select
          aria-label="Checkout"
          value={state.checkout ?? ""}
          onChange={(e) => send({ type: "checkout", id: e.target.value })}
        >
          <option value="" disabled>
            Choose a checkout
          </option>
          {state.choices.map((choice) => (
            <option key={choice.checkoutKey} value={choice.checkoutKey}>
              {choice.label} · {choice.detail}
            </option>
          ))}
        </select>
      )}
      {state.threads.length > 0 && (
        <>
          <label>
            <Search size={15} />
            <input
              type="search"
              placeholder="Search threads"
              aria-label="Search threads"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <h1 className="group">Recent threads</h1>
        </>
      )}
      {matching.map((row) => (
        <button
          key={row.threadId}
          aria-label={row.title}
          onClick={() => send({ type: "open", id: row.threadId })}
        >
          {row.status === "running" ? <CircleDot size={14} /> : <MessageSquare size={14} />}
          <span>{row.title}</span>
          <small>
            {row.status === "completed" || row.status === "idle"
              ? row.activityAt && shortDate.format(Date.parse(row.activityAt))
              : row.status.replaceAll("-", " ")}
          </small>
        </button>
      ))}
      {!matching.length && <p>{empty[state.kind]}</p>}
    </section>
  );
}

function Sidebar() {
  const { state, timeline, patch, access, editor, reset } = useSyncExternalStore(
    subscribe,
    () => current,
  );
  const [startNew, setStartNew] = useState(false);
  if (!state) return <section>Opening Loopy…</section>;
  const { status, actions } = state.connection;
  const connected = status.phase === "connected";
  const writable = access.mode === "write";
  function threads(newThread: boolean) {
    setStartNew(newThread);
    send({ type: "back" });
  }
  const mode = timeline?.controls.runtimeMode ?? "approval-required";
  const pinned =
    writable && !timeline?.controls.archived
      ? timeline?.pendingRequests.find((r) => r.responseCapability !== "not_resumable")
      : undefined;
  const show =
    connected || (state.kind !== "disconnected" && (state.threads.length > 0 || timeline));
  return (
    <>
      {!connected && (
        <section role="status">
          <h1>{status.phase === "connecting" ? "Connecting…" : "Connect to Loopy"}</h1>
          <p>
            {"detail" in status
              ? status.detail
              : status.phase === "not-connected"
                ? "In Loopy desktop, open Settings → Sharing & access and create a pairing code."
                : null}
          </p>
          {actions.includes("connect") && (
            <button className="primary" onClick={() => send({ type: "connect" })}>
              Enter pairing code
            </button>
          )}
          {actions.includes("retry") && (
            <button className="primary" onClick={() => send({ type: "retry" })}>
              Retry
            </button>
          )}
        </section>
      )}
      {show &&
        (state.threadId ? (
          <>
            <div className="title">
              <h1>
                <button onClick={() => threads(false)}>
                  <span>
                    {timeline?.title ??
                      state.threads.find((row) => row.threadId === state.threadId)?.title ??
                      "Conversation"}
                  </span>
                  <ChevronDown size={14} aria-hidden />
                </button>
              </h1>
              <button aria-label="Back to threads" onClick={() => threads(false)}>
                <History size={16} />
              </button>
              {writable && connected && state.live && (
                <button aria-label="New thread" onClick={() => threads(true)}>
                  <SquarePen size={16} />
                </button>
              )}
            </div>
            {timeline ? (
              <Conversation
                key={timeline.threadId}
                timeline={timeline}
                patch={patch}
                writable={writable}
                pinnedId={pinned?.requestId}
              />
            ) : (
              <section>
                {state.threadKind === "deleted"
                  ? "Thread deleted"
                  : state.threadKind === "subscription-error"
                    ? "Unable to load conversation."
                    : "Loading conversation…"}
              </section>
            )}
          </>
        ) : (
          <ThreadList state={state} />
        ))}
      {show &&
        writable &&
        editor &&
        state.checkout &&
        editor.scope === draftScope(state.checkout, state.threadId) &&
        (!state.threadId || timeline) && (
          <Composer
            key={editor.scope + ":" + reset}
            access={access}
            startNew={startNew && !state.threadId}
            editor={editor}
            attach={() => send({ type: "attach-file", scope: editor.scope })}
            request={pinned}
            timeline={timeline}
            live={connected && state.live}
            respond={(action) => send({ type: "chat", scope: editor.scope, action })}
          />
        )}
      {connected && access.mode === "read-only" && (
        <details className="permission">
          <summary>Enable chat</summary>Disconnect, then pair again in Loopy under Settings →
          Sharing &amp; access. Select View environment and Operate tasks. This lets the agent act
          on your machine.
        </details>
      )}
      {connected && access.mode === "unavailable" && (
        <aside>Unable to verify permissions. Reopen Loopy to try again.</aside>
      )}
      {actions.includes("disconnect") && (
        <footer>
          {writable && editor && (!state.threadId || timeline) && (
            <span className="access-mode">
              <ShieldCheck size={13} aria-hidden />
              {timeline?.controls.interactionMode === "plan" && "Plan · "}
              {
                {
                  "approval-required": "Approval required",
                  "auto-accept-edits": "Auto-accept edits",
                  "full-access": "Full access",
                  auto: "Auto",
                }[mode]
              }
            </span>
          )}
          <i className={connected && !state.stale ? "online" : ""} />
          {state.failed
            ? "Sync failed"
            : !connected
              ? "Disconnected"
              : state.stale
                ? "Syncing…"
                : writable
                  ? "Connected"
                  : access.mode === "checking"
                    ? "Checking access…"
                    : "Live · Read-only"}
          <button aria-label="Disconnect" onClick={() => send({ type: "disconnect" })}>
            <Unplug size={14} />
          </button>
        </footer>
      )}
    </>
  );
}
