import type { ReactNode } from "react";
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Link2,
  Link2Off,
  Monitor,
  Plus,
  RefreshCw,
  X,
} from "lucide-react";
import type { Bot, Feed, Link, Snapshot } from "../domain.ts";
import { isWorking } from "../t3/thread.ts";
import { type ChatActions, Conversation, Status } from "./Conversation.tsx";
import { errorMessage, IconButton, run } from "./shared.tsx";
import "./work.css";

const sections = ["Needs you", "Working", "Recent"] as const;
function section(feed?: Feed) {
  if (feed?.thread?.pendingRequestCount && !feed.error) return "Needs you";
  if (feed?.thread && isWorking(feed.thread.status) && !feed.error) return "Working";
  return "Recent";
}

export function workSignal(links: Link[], feeds: Snapshot["feeds"]) {
  if (links.some((link) => section(feeds[link.id]) === "Needs you")) return "decision";
  if (links.some((link) => section(feeds[link.id]) === "Working")) return "working";
  return links.some((link) => link.delivery?.unread) ? "unread" : "";
}

export function WorkPanel({
  bot,
  state,
  link,
  links,
  actions,
  back,
  close,
  forget,
  feedback,
  children,
}: {
  bot: Bot;
  state: Snapshot;
  link?: Link;
  links: Link[];
  actions: ChatActions;
  back: () => void;
  close: () => void;
  forget: (id: string) => void;
  feedback: ReactNode;
  children: ReactNode;
}) {
  const { host, feeds } = state;
  const feed = link && feeds[link.id];
  const connected = host.state === "connected";
  const online =
    host.state === "connecting"
      ? "Connecting…"
      : host.state === "offline"
        ? "T3 offline"
        : "Connect T3";
  const ordered = links.toSorted(
    (a, b) => (b.delivery?.at ?? b.createdAt) - (a.delivery?.at ?? a.createdAt),
  );
  const execute = (type: "refresh" | "open") => {
    if (link)
      void run({ type, linkId: link.id }).catch((error) => actions.warn(errorMessage(error)));
  };

  return (
    <section aria-label="T3 threads" id="work-panel" className="work-panel">
      <header className="work-header">
        {link ? (
          <button onClick={back}>
            <ChevronLeft />
            All threads
          </button>
        ) : (
          <h2>T3 threads</h2>
        )}
        <div className="top-tools right">
          {link && (
            <>
              {feed?.openURL && (
                <IconButton title="Open in T3" onClick={() => execute("open")}>
                  <ArrowUpRight />
                </IconButton>
              )}
              {feed && (
                <IconButton title="Refresh thread" onClick={() => execute("refresh")}>
                  <RefreshCw />
                </IconButton>
              )}
              <IconButton
                title="Unlink thread"
                onClick={() =>
                  actions.confirm(
                    "Remove this thread from " +
                      bot.name +
                      "? It will keep running in T3. You can link it again at any time.",
                    async () => {
                      await run({ type: "unlink", linkId: link.id });
                      forget(link.id);
                    },
                    "Unlink thread",
                  )
                }
              >
                <Link2Off />
              </IconButton>
            </>
          )}
          <IconButton title="Close T3 panel" onClick={close}>
            <X />
          </IconButton>
        </div>
      </header>
      {feedback}
      {link ? (
        <>
          <div className="work-title">
            <h2>{feed?.thread?.title ?? link.title}</h2>
            <div className="between">
              <span className="truncate">{link.project}</span>
              {connected && <Status feed={feed} />}
            </div>
          </div>
          <Conversation bot={bot} link={link} state={state} actions={actions} />
          {children}
        </>
      ) : (
        <>
          <div className="work-list">
            {!ordered.length && (
              <div className="work-empty">
                <Monitor />
                <strong>{connected ? "No threads yet" : "Connect T3 Code"}</strong>
                <p>
                  {connected
                    ? "Start a task or link an existing thread. Updates will appear in your chat with " +
                      bot.name +
                      "."
                    : "Give " + bot.name + " a coding task and follow it here while you chat."}
                </p>
                {!connected && (
                  <button className="secondary" onClick={actions.connect}>
                    {online}
                  </button>
                )}
              </div>
            )}
            {sections.map((title) => {
              const group = ordered.filter((item) => section(feeds[item.id]) === title);
              return (
                group.length > 0 && (
                  <section key={title}>
                    <h3>{title}</h3>
                    {group.map((item) => {
                      const task = feeds[item.id];
                      return (
                        <button
                          className="work-row"
                          key={item.id}
                          onClick={() => actions.choose(bot.id, item.id)}
                        >
                          <span>
                            <strong className="truncate">
                              {item.delivery?.unread && <i className="signal unread" />}
                              {task?.thread?.title ?? item.title}
                            </strong>
                            <small>
                              <span className="truncate">{item.project}</span>
                              {connected ? <Status feed={task} /> : "Offline"}
                            </small>
                          </span>
                          <ChevronRight />
                        </button>
                      );
                    })}
                  </section>
                )
              );
            })}
          </div>
          {(connected || links.length > 0) && (
            <div className="work-actions">
              {connected ? (
                <>
                  {host.canWrite && (
                    <button onClick={() => actions.task()}>
                      <Plus />
                      New T3 task
                    </button>
                  )}
                  <button onClick={actions.attach}>
                    <Link2 />
                    Link a thread
                  </button>
                </>
              ) : (
                <button onClick={actions.connect}>
                  <Monitor />
                  {online}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
