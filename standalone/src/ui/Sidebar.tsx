import { useState } from "react";
import { CodeXml, Link2, MessageCircle, Plus, Search, Settings2, X } from "lucide-react";
import type { Snapshot } from "../domain.ts";
import { isWorking, threadState } from "../t3/thread.ts";
import { Avatar } from "./Avatar.tsx";
import { IconButton } from "./shared.tsx";
import type { ChatActions } from "./Conversation.tsx";

export function Sidebar({
  state,
  actions,
  newBot,
  inert,
  settings,
  search,
  toggleSearch,
}: {
  state: Snapshot;
  actions: ChatActions;
  newBot: () => void;
  inert: boolean;
  settings: () => void;
  search: boolean;
  toggleSearch: () => void;
}) {
  const { local, host, feeds } = state;
  const [input, setInput] = useState("");
  const query = search && input.trim().toLocaleLowerCase();
  const match = (text: string) => !query || text.toLocaleLowerCase().includes(query);
  const hostTitle = {
    connected: host.label || "T3 connected",
    connecting: "Connecting…",
    disconnected: "Connect T3",
    expired: "Sign in to T3",
    offline: "T3 offline",
  }[host.state];

  return (
    <aside aria-label="Bots" inert={inert}>
      <div className="sidebar-title">
        <h1>Loopy</h1>
        <IconButton
          title={search ? "Close search" : "Search bots and threads"}
          onClick={toggleSearch}
        >
          {search ? <X /> : <Search />}
        </IconButton>
        <IconButton title="New bot" onClick={newBot}>
          <Plus />
        </IconButton>
      </div>
      {search && (
        <input
          className="search"
          autoFocus
          type="search"
          placeholder="Search bots and threads"
          aria-label="Search bots and threads"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              toggleSearch();
            }
          }}
        />
      )}
      <nav>
        {local.bots.map((bot) => {
          const active = local.selectedBot === bot.id;
          const all = local.links.filter((link) => link.botId === bot.id);
          const links = all.filter(
            (link) =>
              match(bot.name) ||
              match(link.project) ||
              match(feeds[link.id]?.thread?.title ?? link.title),
          );
          if (!links.length && !match(bot.name)) return null;
          const last = local.messages.findLast((message) => message.botId === bot.id);
          const pending = all.filter((link) => feeds[link.id]?.thread?.pendingRequestCount);
          const working = all.filter((link) => isWorking(feeds[link.id]?.thread?.status ?? ""));
          const sub =
            state.replies[bot.id] !== undefined
              ? "Replying…"
              : pending.length
                ? pending.length + " waiting for you"
                : working.length
                  ? working.length + " working"
                  : all.length
                    ? all.length + (all.length === 1 ? " thread" : " threads")
                    : last?.text ||
                      bot.model ||
                      (bot.id === "loopy"
                        ? "Personal assistant"
                        : bot.id === "bolt"
                          ? "Coding assistant"
                          : "New conversation");
          return (
            <section key={bot.id}>
              <button
                className={"bot-row" + (active ? " selected" : "")}
                aria-current={active && !local.selectedLink ? "page" : undefined}
                onClick={() => actions.choose(bot.id, null)}
              >
                <Avatar face={bot.avatar} />
                <span className="row-copy">
                  <strong className="truncate">{bot.name}</strong>
                  <small className={"truncate" + (pending.length ? " attention" : "")}>{sub}</small>
                </span>
              </button>
              {(active || query) && (
                <div className="branch">
                  {links.toReversed().map((link) => {
                    const thread = feeds[link.id]?.thread;
                    const title = thread?.title ?? link.title;
                    return (
                      <button
                        key={link.id}
                        aria-label={title + (thread ? " · " + threadState(thread) : "")}
                        aria-current={local.selectedLink === link.id ? "page" : undefined}
                        onClick={() => actions.choose(bot.id, link.id)}
                      >
                        {thread?.pendingRequestCount ? (
                          <i className="signal decision" />
                        ) : thread && isWorking(thread.status) ? (
                          <i className="signal working" />
                        ) : (
                          <MessageCircle />
                        )}
                        <span className="truncate">{title}</span>
                        <small className="truncate">{link.project}</small>
                      </button>
                    );
                  })}
                  {active && !query && (
                    <button onClick={() => actions.task()}>
                      <Plus />
                      New T3 task
                    </button>
                  )}
                </div>
              )}
            </section>
          );
        })}
        {query && <p className="no-results hint">No matching bots or threads.</p>}
      </nav>
      <div className="sidebar-bottom">
        <button className="link-existing" onClick={actions.attach}>
          <Link2 />
          Link a thread
        </button>
        <div className="connection-bar">
          <button className={"host " + host.state} onClick={actions.connect}>
            {host.state === "disconnected" ? <CodeXml /> : <i className="signal" />}
            <span className="truncate">{hostTitle}</span>
          </button>
          <IconButton title="Settings" onClick={settings}>
            <Settings2 />
          </IconButton>
        </div>
      </div>
    </aside>
  );
}
