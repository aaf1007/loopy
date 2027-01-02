import { useState } from "react";
import { LayoutGrid, MessageCircle, Monitor, Plus, Search, Settings2, X } from "lucide-react";
import type { Bot, Link, Snapshot } from "../domain.ts";
import { activeChat } from "../chats.ts";
import { threadState } from "../t3/thread.ts";
import { Avatar } from "./Avatar.tsx";
import { clock, IconButton } from "./shared.tsx";
import type { ChatActions } from "./Conversation.tsx";
import { workSignal } from "./WorkPanel.tsx";

const roles: Record<string, string> = {
  loopy: "My everyday assistant",
  bolt: "Coding and reviews",
  scout: "Plans trips and outings",
  clover: "Helps me study",
};

function lastActivity(bot: Bot, links: Link[], state: Snapshot) {
  const { local, feeds } = state;
  const last = local.messages.findLast((message) => message.botId === bot.id);
  const signal = workSignal(links, feeds);
  const question = links.find((link) => feeds[link.id]?.thread?.pendingRequestCount);
  const unread = links.find((link) => link.delivery?.unread);
  const target = question ?? unread;
  const latest = target ?? links[0];
  const time = latest?.delivery?.at ?? latest?.createdAt ?? 0;
  const chatId = activeChat(local, bot.id)?.id;
  if (state.replies[chatId ?? bot.id] !== undefined)
    return { text: "Replying…", signal, target, time: last?.createdAt };
  if (latest && (question || unread || time > (last?.createdAt ?? 0))) {
    const feed = feeds[latest.id];
    const detail = feed?.question?.questions[0]?.question;
    const text = detail || (!question && feed?.preview) || feed?.thread?.title || latest.title;
    return { text, signal, target, time };
  }
  return {
    text: last?.text || roles[bot.id] || "New conversation",
    signal,
    target,
    time: last?.createdAt,
  };
}

export function Sidebar({
  state,
  actions,
  newBot,
  inert,
  settings,
  apps,
  search,
  toggleSearch,
}: {
  state: Snapshot;
  actions: ChatActions;
  newBot: () => void;
  inert: boolean;
  settings: () => void;
  apps: () => void;
  search: boolean;
  toggleSearch: () => void;
}) {
  const { local, host, feeds } = state;
  const [input, setInput] = useState("");
  const query = search && input.trim().toLocaleLowerCase();
  const match = (text: string) => !query || text.toLocaleLowerCase().includes(query);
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
          autoFocus
          className="search"
          type="search"
          placeholder="Search chats and threads"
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
          const all = local.links
            .filter((link) => link.botId === bot.id)
            .sort((a, b) => (b.delivery?.at ?? b.createdAt) - (a.delivery?.at ?? a.createdAt));
          const chats = query
            ? local.chats.filter((chat) => chat.botId === bot.id && match(chat.title))
            : [];
          const links = query
            ? all.filter(
                (link) => match(link.project) || match(feeds[link.id]?.thread?.title ?? link.title),
              )
            : [];
          if (!match(bot.name) && !chats.length && !links.length) return null;
          const active = local.selectedBot === bot.id;
          const { text, signal, time, target } = lastActivity(bot, all, state);
          return (
            <section key={bot.id}>
              <button
                className={"bot-row" + (active ? " selected" : "")}
                aria-current={active ? "page" : undefined}
                onClick={() =>
                  target ? actions.openChat(bot.id, target.chatId) : actions.choose(bot.id, null)
                }
              >
                <span className="contact-face">
                  <Avatar face={bot.avatar} />
                  {signal && <i className={"signal " + signal} />}
                </span>
                <span className="row-copy">
                  <span className="between">
                    <strong className="truncate">{bot.name}</strong>
                    {time && <time>{clock(time)}</time>}
                  </span>
                  <small className={"truncate" + (signal === "decision" ? " attention" : "")}>
                    {text.replace(/^[#*\s-]+/, "")}
                  </small>
                </span>
              </button>
              {(chats.length > 0 || links.length > 0) && (
                <div className="branch">
                  {chats.map((chat) => (
                    <button key={chat.id} onClick={() => actions.openChat(bot.id, chat.id)}>
                      <MessageCircle />
                      <span className="truncate">{chat.title}</span>
                    </button>
                  ))}
                  {links.map((link) => {
                    const thread = feeds[link.id]?.thread;
                    return (
                      <button key={link.id} onClick={() => actions.choose(bot.id, link.id)}>
                        <Monitor />
                        <span className="truncate">{thread?.title ?? link.title}</span>
                        <small>{thread ? threadState(thread) : link.project}</small>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })}
        {query && <p className="no-results hint">No matching chats or threads.</p>}
      </nav>
      <div className="sidebar-bottom connection-bar">
        <button className={"host " + host.state} onClick={apps}>
          <LayoutGrid />
          Apps{host.state !== "disconnected" && <i className="signal" />}
        </button>
        <IconButton title="Settings" onClick={settings}>
          <Settings2 />
        </IconButton>
      </div>
    </aside>
  );
}
