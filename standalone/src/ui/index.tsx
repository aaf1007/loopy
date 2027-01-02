import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowUpRight,
  ChevronLeft,
  CodeXml,
  Link2Off,
  PanelLeft,
  RefreshCw,
  X,
} from "lucide-react";
import type { Bot, Command, Proposal, Snapshot } from "../domain.ts";
import { ChatMenu } from "./ChatMenu.tsx";
import { activeChat, inChat } from "../chats.ts";
import { BotEditor } from "./BotEditor.tsx";
import { Connection } from "./Connection.tsx";
import { Composer, type Draft } from "./Composer.tsx";
import { type ChatActions, Conversation, Status } from "./Conversation.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { Tasks } from "./Tasks.tsx";
import { Dialog, errorMessage, IconButton, run, value } from "./shared.tsx";
import "./style.css";

type Modal =
  | { type: "connect" | "settings" }
  | { type: "bot"; bot?: Bot }
  | {
      type: "launch" | "attach";
      owner: string;
      chatId?: string;
      proposalId?: string;
      draft?: Partial<Proposal>;
      clearKey?: string;
    }
  | { type: "confirm"; message: string; action: () => Promise<void>; label: string };

function App({ state }: { state: Snapshot }) {
  const { host, local } = state;
  const bot = local.bots.find((item) => item.id === local.selectedBot) ?? local.bots[0]!;
  const link = local.links.find((item) => item.id === local.selectedLink && item.botId === bot.id);
  const feed = link && state.feeds[link.id];
  const chatId = activeChat(local, bot.id)?.id;
  const key = link?.id ?? chatId ?? bot.id;
  const [modal, setModal] = useState<Modal>();
  const [query, setQuery] = useState(false);
  const [sidebar, setSidebar] = useState(false);
  const [warning, setWarning] = useState("");
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [confirming, setConfirming] = useState(false);
  const warn = (error: unknown) => setWarning(errorMessage(error));
  const send = (command: Command) => {
    void run(command).catch(warn);
  };
  function clearDraft(id: string) {
    setDrafts((previous) => {
      const next = { ...previous };
      delete next[id];
      return next;
    });
  }
  function updateDraft(id: string, patch: Partial<Draft>, restore = false) {
    setDrafts((previous) => {
      const current = previous[id] ?? { text: "" };
      if (restore && (current.text || current.brief || current.mode)) return previous;
      return { ...previous, [id]: { ...current, ...patch } };
    });
  }
  function close() {
    if (confirming) return;
    if (
      host.state === "connecting" &&
      !host.endpoint &&
      (modal?.type === "connect" || modal?.type === "launch" || modal?.type === "attach")
    )
      send({ type: "cancelConnect" });
    setModal(undefined);
  }
  function open(dialog: Modal) {
    setSidebar(false);
    setModal(dialog);
  }

  const actions: ChatActions = {
    task: (draft, clear, proposalId) =>
      open({
        type: "launch",
        owner: bot.id,
        chatId,
        proposalId,
        draft,
        clearKey: clear ? key : undefined,
      }),
    attach: () => open({ type: "attach", owner: bot.id, chatId }),
    newChat: () => send({ type: "newChat", botId: bot.id }),
    openChat: (botId, target) => {
      setSidebar(false);
      setQuery(false);
      send({ type: "openChat", botId, chatId: target });
    },
    connect: () => open({ type: "connect" }),
    profile: () => open({ type: "bot", bot }),
    choose: (botId, linkId) => {
      setSidebar(false);
      setQuery(false);
      send({ type: "choose", botId, linkId });
    },
    warn: setWarning,
    confirm: (message, action, label) => open({ type: "confirm", message, action, label }),
  };
  const disconnect = () =>
    actions.confirm(
      "Remove this Mac’s thread links, pending requests and T3 model preferences? T3 keeps your threads and running tasks. Your private chats stay here.",
      () => run({ type: "disconnect" }),
      "Disconnect",
    );

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (modal || event.isComposing || document.querySelector("dialog[open],:popover-open"))
        return;
      if (event.key === "Escape") {
        if (sidebar || query) {
          setSidebar(false);
          setQuery(false);
        } else if (link) actions.choose(bot.id, null);
        return;
      }
      if (!event.metaKey && !event.ctrlKey) return;
      switch (event.key.toLowerCase()) {
        case "n":
          if (event.shiftKey) actions.task();
          else actions.newChat();
          break;
        case "k":
          setSidebar(true);
          setQuery(true);
          break;
        case ",":
          open({ type: "settings" });
          break;
        default:
          return;
      }
      event.preventDefault();
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  });

  function renderModal() {
    if (!modal) return;
    if (modal.type === "confirm") {
      const submit = async () => {
        setConfirming(true);
        try {
          await modal.action();
        } catch (error) {
          warn(error);
        } finally {
          setConfirming(false);
          setModal(undefined);
        }
      };
      return (
        <Dialog title={modal.label + "?"} close={close}>
          <p>{modal.message}</p>
          <div className="actions confirm-actions">
            <button className="secondary" data-focus disabled={confirming} onClick={close}>
              Cancel
            </button>
            <button className="danger" disabled={confirming} onClick={() => void submit()}>
              {modal.label}
            </button>
          </div>
        </Dialog>
      );
    }
    if (modal.type === "bot") {
      const target = modal.bot;
      return (
        <Dialog title={target ? "Bot settings" : "New bot"} close={close}>
          <BotEditor
            state={state}
            bot={target}
            canDelete={!!target && local.bots.length > 1}
            loadModels={async () => value(await window.loopy.models())}
            onSave={async (next) => {
              await run({ type: "saveBot", bot: next });
              close();
            }}
            onDelete={() =>
              target &&
              actions.confirm(
                "Delete " +
                  target.name +
                  " and its private messages, notes and thread links? The threads remain in T3.",
                async () => {
                  await run({ type: "deleteBot", botId: target.id });
                  clearDraft(target.id);
                  for (const item of [...local.chats, ...local.links]) {
                    if (item.botId === target.id) clearDraft(item.id);
                  }
                },
                "Delete bot",
              )
            }
          />
        </Dialog>
      );
    }
    if (modal.type === "settings") {
      return (
        <Dialog title="Settings" close={close}>
          <div className="stack preferences">
            <div className="between">
              <label htmlFor="theme">Appearance</label>
              <select
                id="theme"
                value={local.theme}
                onChange={(event) =>
                  send({
                    type: "settings",
                    notifications: local.notifications,
                    theme: event.target.value as typeof local.theme,
                  })
                }
              >
                <option value="dark">Dark</option>
                <option value="light">Light</option>
                <option value="system">System</option>
              </select>
            </div>
            <label className="between">
              Notify me when a task needs attention or finishes
              <input
                type="checkbox"
                checked={local.notifications}
                onChange={(event) =>
                  send({
                    type: "settings",
                    notifications: event.target.checked,
                    theme: local.theme,
                  })
                }
              />
            </label>
            <button className="secondary" onClick={actions.connect}>
              T3 connection
            </button>
            <button className="secondary" onClick={actions.profile}>
              Edit {bot.name}
            </button>
            <p className="hint">
              Bot profiles, notes and private messages are saved on this Mac. Linked conversations
              are loaded from T3.
            </p>
            <button
              className="danger"
              disabled={!local.messages.some(inChat(bot.id, chatId))}
              onClick={() =>
                actions.confirm(
                  "Clear the messages in this conversation with " +
                    bot.name +
                    "? Notes and T3 threads will stay.",
                  () => run({ type: "clear", botId: bot.id, chatId }),
                  "Clear private chat",
                )
              }
            >
              Clear private chat with {bot.name}
            </button>
          </div>
        </Dialog>
      );
    }
    if (
      modal.type === "connect" ||
      !host.environmentId ||
      host.state === "expired" ||
      (modal.type === "launch" && !host.canWrite)
    ) {
      return (
        <Dialog
          title={host.state === "connected" ? "T3 connection" : "Connect T3"}
          close={close}
          key="connection"
        >
          {modal.type === "launch" && host.state === "connected" && (
            <p className="caution">You need supervised access to start a task.</p>
          )}
          <Connection host={host} close={close} disconnect={disconnect} />
        </Dialog>
      );
    }
    if (modal.type === "launch" || modal.type === "attach") {
      return (
        <Dialog
          key={modal.type}
          title={modal.type === "launch" ? "New T3 task" : "Link a thread"}
          close={close}
        >
          <Tasks
            state={state}
            owner={modal.owner}
            chatId={modal.chatId}
            proposalId={modal.proposalId}
            mode={modal.type}
            draft={modal.draft}
            close={close}
            done={() => {
              if (modal.clearKey) clearDraft(modal.clearKey);
              setModal(undefined);
            }}
          />
        </Dialog>
      );
    }
  }

  return (
    <div className={"app theme-" + local.theme + (sidebar ? " sidebar-open" : "")}>
      {sidebar && (
        <button aria-label="Close sidebar" className="scrim" onClick={() => setSidebar(false)} />
      )}
      <Sidebar
        state={state}
        actions={actions}
        settings={() => open({ type: "settings" })}
        newBot={() => open({ type: "bot" })}
        search={query}
        toggleSearch={() => setQuery(!query)}
      />
      <main inert={sidebar && window.matchMedia("(max-width: 740px)").matches}>
        <header className="titlebar">
          <div className="top-tools">
            <IconButton className="show-sidebar" title="Show bots" onClick={() => setSidebar(true)}>
              <PanelLeft />
            </IconButton>
            {link && (
              <IconButton
                title={"Back to " + bot.name}
                onClick={() => actions.choose(bot.id, null)}
              >
                <ChevronLeft />
              </IconButton>
            )}
            {feed?.thread && <Status feed={feed} />}
          </div>
          <ChatMenu key={bot.id} local={local} bot={bot} actions={actions} forget={clearDraft} />
          <div className="top-tools right">
            {link ? (
              <>
                {feed?.openURL && (
                  <IconButton
                    title="Open in T3"
                    onClick={() => send({ type: "open", linkId: link.id })}
                  >
                    <ArrowUpRight />
                  </IconButton>
                )}
                {feed && (
                  <IconButton
                    title="Refresh thread"
                    onClick={() => send({ type: "refresh", linkId: link.id })}
                  >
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
                        clearDraft(key);
                      },
                      "Unlink thread",
                    )
                  }
                >
                  <Link2Off />
                </IconButton>
              </>
            ) : (
              <IconButton title="Start a coding task" onClick={() => actions.task()}>
                <CodeXml />
              </IconButton>
            )}
          </div>
        </header>
        {(warning || state.notice) && (
          <div className="toast" role="alert">
            <span>{warning || state.notice}</span>
            <IconButton
              title="Dismiss message"
              onClick={() => (warning ? setWarning("") : send({ type: "dismissNotice" }))}
            >
              <X />
            </IconButton>
          </div>
        )}
        <Conversation key={key} bot={bot} link={link} state={state} actions={actions} />
        <Composer
          key={"input-" + key}
          bot={bot}
          link={link}
          state={state}
          actions={actions}
          draft={drafts[key] ?? { text: "" }}
          update={(patch, restore) => updateDraft(key, patch, restore)}
        />
      </main>
      {renderModal()}
    </div>
  );
}

const root = createRoot(document.getElementById("root")!);
let latest: Snapshot | undefined;
function render(state: Snapshot) {
  latest = state;
  root.render(<App state={state} />);
}
window.loopy.listen((update) => {
  if ("reply" in update) {
    if (latest)
      render({ ...latest, replies: { ...latest.replies, [update.replyKey]: update.reply } });
  } else render(update);
});
void window.loopy
  .snapshot()
  .then((state) => {
    if (!latest) render(state);
  })
  .catch(() =>
    root.render(<p role="alert">Couldn’t load this profile. Quit and reopen Loopy Bots.</p>),
  );
