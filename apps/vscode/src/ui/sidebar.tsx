import { t, statusLabel } from "../strings";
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
      accept: t("Approved once"),
      acceptForSession: t("Approved for this session"),
      acceptAlways: t("Always approved"),
      decline: t("Declined"),
      cancel: t("Cancelled"),
    }[item.decision];
  const answers = Object.values(item.answers ?? {})
    .flat()
    .filter((v) => typeof v === "string");
  return answers.join(" · ") || statusLabel(item.status);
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
          <summary>{t("Reasoning")}</summary>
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
              {step.text} · {statusLabel(step.status)}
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
        role="region"
        tabIndex={0}
        aria-label={t("Conversation")}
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
            {timeline.history.loading ? t("Loading…") : t("Load earlier messages")}
          </button>
        )}
        {timeline.history.error && <p>{t("Earlier messages could not be loaded.")}</p>}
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
          <div className="tool" role="status">
            <CircleDot size={14} /> {t("Working…")}
          </div>
        )}
      </div>
      {jump && (
        <button
          className="jump"
          onClick={() => {
            follow.current = reduceFollowScroll(follow.current, { type: "jump-to-latest" }).state;
            scroll.current?.focus({ preventScroll: true });
            if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
            setJump(false);
          }}
        >
          <ArrowDown size={13} /> {t("Jump to latest")}
        </button>
      )}
    </>
  );
}

const empty = {
  disconnected: t("Connecting…"),
  loading: t("Loading threads…"),
  "subscription-error": t("Unable to load threads."),
  "no-threads": t("No threads in this checkout yet."),
  "empty-workspace": t("Open a local project."),
  "unsupported-workspace": t("Open a local project."),
  "no-matching-project": t(
    "Open this folder as a project in Loopy desktop to see its threads here.",
  ),
  "ambiguous-checkout": t("Choose a checkout to view its threads."),
  offline: t("Offline"),
  ready: t("No matching threads"),
};

const shortDate = new Intl.DateTimeFormat(document.documentElement.lang, {
  month: "short",
  day: "numeric",
});
function ThreadList({ state, returnTo }: { state: SidebarState; returnTo: string | null }) {
  const previousRow = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (returnTo) previousRow.current?.focus();
  }, [returnTo]);
  const [query, setQuery] = useState("");
  const matching = state.threads.filter((row) =>
    row.title.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <section className="list">
      {state.choices.length === 1 && <div className="checkout">{state.choices[0]?.detail}</div>}
      {state.choices.length > 1 && (
        <select
          aria-label={t("Checkout")}
          value={state.checkout ?? ""}
          onChange={(e) => send({ type: "checkout", id: e.target.value })}
        >
          <option value="" disabled>
            {t("Choose a checkout")}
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
              placeholder={t("Search threads")}
              aria-label={t("Search threads")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <h1 className="group">{t("Recent threads")}</h1>
        </>
      )}
      {matching.map((row) => (
        <button
          key={row.threadId}
          ref={row.threadId === returnTo ? previousRow : undefined}
          aria-label={row.title}
          aria-description={statusLabel(row.status)}
          onClick={() => send({ type: "open", id: row.threadId })}
        >
          {row.status === "running" ? <CircleDot size={14} /> : <MessageSquare size={14} />}
          <span>{row.title}</span>
          <small>
            {row.status === "completed" || row.status === "idle"
              ? row.activityAt && shortDate.format(Date.parse(row.activityAt))
              : statusLabel(row.status)}
          </small>
        </button>
      ))}
      {!matching.length && <p role="status">{empty[state.kind]}</p>}
    </section>
  );
}

function Sidebar() {
  const { state, timeline, patch, access, editor, reset } = useSyncExternalStore(
    subscribe,
    () => current,
  );
  const [startNew, setStartNew] = useState(false);
  const [returnTo, setReturnTo] = useState<string | null>(null);
  if (!state) return <section role="status">{t("Opening Loopy…")}</section>;
  const { status, actions } = state.connection;
  const connected = status.phase === "connected";
  const writable = access.mode === "write";
  function threads(newThread: boolean) {
    setReturnTo(newThread ? null : (state?.threadId ?? null));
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
        <section aria-live="polite">
          <h1>{status.phase === "connecting" ? t("Connecting…") : t("Connect to Loopy")}</h1>
          <p>
            {"detail" in status
              ? status.detail
              : status.phase === "not-connected"
                ? t("In Loopy desktop, open Settings → Sharing & access and create a pairing code.")
                : null}
          </p>
          {status.phase === "not-connected" && (
            <p>
              {t(
                "Choose View environment to read threads. Add Operate tasks to send messages and approve actions on this computer.",
              )}
            </p>
          )}
          {actions.includes("connect") && (
            <button className="primary" onClick={() => send({ type: "connect" })}>
              {t("Enter pairing code")}
            </button>
          )}
          {actions.includes("retry") && (
            <button className="primary" onClick={() => send({ type: "retry" })}>
              {t("Retry")}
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
                      t("Conversation")}
                  </span>
                  <ChevronDown size={14} aria-hidden />
                </button>
              </h1>
              <button aria-label={t("Back to threads")} onClick={() => threads(false)}>
                <History size={16} />
              </button>
              {writable && connected && state.live && (
                <button aria-label={t("New thread")} onClick={() => threads(true)}>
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
              <section role="status">
                {state.threadKind === "deleted"
                  ? t("Thread deleted")
                  : state.threadKind === "subscription-error"
                    ? t("Unable to load conversation.")
                    : t("Loading conversation…")}
              </section>
            )}
          </>
        ) : (
          <ThreadList state={state} returnTo={returnTo} />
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
          <summary>{t("Enable chat")}</summary>
          {t(
            "Disconnect, then pair again in Loopy under Settings → Sharing & access. Select View environment and Operate tasks. This lets the agent act on your machine.",
          )}
        </details>
      )}
      {connected && access.mode === "unavailable" && (
        <aside>{t("Unable to verify permissions. Reopen Loopy to try again.")}</aside>
      )}
      {actions.includes("disconnect") && (
        <footer>
          {writable && editor && (!state.threadId || timeline) && (
            <span className="access-mode">
              <ShieldCheck size={13} aria-hidden />
              {timeline?.controls.interactionMode === "plan" && t("Plan · ")}
              {
                {
                  "approval-required": t("Approval required"),
                  "auto-accept-edits": t("Auto-accept edits"),
                  "full-access": t("Full access"),
                  auto: t("Auto"),
                }[mode]
              }
            </span>
          )}
          <i className={connected && !state.stale ? "online" : ""} />
          <span role="status">
            {state.failed
              ? t("Sync failed")
              : !connected
                ? t("Disconnected")
                : state.stale
                  ? t("Syncing…")
                  : writable
                    ? t("Connected")
                    : access.mode === "checking"
                      ? t("Checking access…")
                      : t("Live · Read-only")}
          </span>
          <button aria-label={t("Disconnect")} onClick={() => send({ type: "disconnect" })}>
            <Unplug size={14} />
          </button>
        </footer>
      )}
    </>
  );
}
