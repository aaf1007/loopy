import { useEffect, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { ChevronRight, MessageCircle, Monitor, PanelLeft, PanelRight, X } from "lucide-react";
import { BotPanel } from "./BotPanel.tsx";
import { WorkPanel, workSignal } from "./WorkPanel.tsx";
import type { Bot, Command, Proposal, Snapshot } from "../domain.ts";
import { ChatModelDialog, modelLabel } from "./ChatModel.tsx";
import type { FileMessage } from "../documents.ts";
import { engineNames } from "../engine.ts";
import { FileView } from "./FileView.tsx";
import { ChatMenu } from "./ChatMenu.tsx";
import { activeChat, inChat } from "../chats.ts";
import { Avatar } from "./Avatar.tsx";
import { BotEditor } from "./BotEditor.tsx";
import { Connection } from "./Connection.tsx";
import { Composer, type Draft } from "./Composer.tsx";
import { type ChatActions, Conversation, SavedReplies } from "./Conversation.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { Tasks } from "./Tasks.tsx";
import { Dialog, errorMessage, IconButton, previewLine, run } from "./shared.tsx";
import "./style.css";

type Modal =
  | { type: "connect" | "settings" | "apps" | "bookmarks" | "chat-model" | "subscription" }
  | { type: "bot"; bot?: Bot }
  | { type: "file"; file: FileMessage }
  | {
      type: "launch" | "attach";
      owner: string;
      chatId?: string;
      proposalId?: string;
      draft?: Partial<Proposal>;
      clearKey?: string;
    }
  | { type: "confirm"; message: string; action: () => Promise<void>; label: string };

function watchWidth(query: string) {
  const media = window.matchMedia(query);
  const subscribe = (update: () => void) => {
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  };
  return () => useSyncExternalStore(subscribe, () => media.matches);
}
const useSmallWindow = watchWidth("(max-width: 740px)");
const useOverlay = watchWidth("(max-width: 960px)");

function UpdateNotice({ state, actions }: { state: Snapshot; actions: ChatActions }) {
  const [dismissed, setDismissed] = useState<string>();
  const link = state.local.links
    .filter((item) => item.delivery?.unread)
    .sort((a, b) => b.delivery!.at - a.delivery!.at)[0];
  if (!link?.delivery) return null;
  const key = link.id + link.delivery.key;
  const bot = state.local.bots.find((item) => item.id === link.botId);
  if (!bot || dismissed === key) return null;
  const feed = state.feeds[link.id];
  const title = feed?.thread?.title ?? link.title;
  const label = feed?.question?.questions[0]?.question || feed?.preview || title;
  return (
    <div className="update-notice" role="status">
      <button onClick={() => actions.openChat(link.botId, link.chatId)}>
        <Avatar face={bot.avatar} size={19} />
        <span className="truncate">
          <b>{bot.name}</b> · {previewLine(label)}
        </span>
        <ChevronRight />
      </button>
      <IconButton title="Dismiss update" onClick={() => setDismissed(key)}>
        <X />
      </IconButton>
    </div>
  );
}

function App({ state }: { state: Snapshot }) {
  const { host, local } = state;
  const bot = local.bots.find((item) => item.id === local.selectedBot) ?? local.bots[0]!;
  const link = local.links.find((item) => item.id === local.selectedLink && item.botId === bot.id);
  const links = local.links.filter((item) => item.botId === bot.id);
  const signal = workSignal(links, state.feeds);
  const [panel, setPanel] = useState<{ botId: string; view: "t3" | "bot" }>();
  const details = panel?.botId === bot.id && panel.view === "bot" && !link;
  const showT3 = !!link || (panel?.botId === bot.id && panel.view === "t3");
  const showPanel = showT3 || details;
  const small = useSmallWindow();
  const overlay = useOverlay() && showPanel;
  const chatId = activeChat(local, bot.id)?.id;
  const key = chatId ?? bot.id;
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
      const next = { ...current, ...patch };
      next.destination =
        next.text || next.brief
          ? (next.destination ?? bot.subscription?.engine ?? "ollama")
          : undefined;
      return { ...previous, [id]: next };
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
    newChat: () => {
      setSidebar(false);
      setQuery(false);
      setPanel(undefined);
      send({ type: "newChat", botId: bot.id });
    },
    openChat: (botId, target) => {
      setSidebar(false);
      setQuery(false);
      setPanel(undefined);
      send({ type: "openChat", botId, chatId: target });
    },
    connect: () => open({ type: "connect" }),
    profile: () => open({ type: "bot", bot }),
    model: () => open({ type: "chat-model" }),
    subscription: () => open({ type: "subscription" }),
    file: (file) => open({ type: "file", file }),
    bookmarks: () => open({ type: "bookmarks" }),
    choose: (botId, linkId) => {
      setSidebar(false);
      setQuery(false);
      setPanel(linkId ? { botId, view: "t3" } : undefined);
      send({ type: "choose", botId, linkId });
    },
    warn: setWarning,
    confirm: (message, action, label) => open({ type: "confirm", message, action, label }),
  };
  function showDetails() {
    if (link) send({ type: "choose", botId: bot.id, linkId: null });
    setPanel({ botId: bot.id, view: "bot" });
  }
  function showThreads() {
    setPanel({ botId: bot.id, view: "t3" });
  }
  function closePanel() {
    setPanel(undefined);
    if (link) send({ type: "choose", botId: bot.id, linkId: null });
  }
  const disconnect = () =>
    actions.confirm(
      "Remove this Mac’s thread links, pending requests and T3 model preferences? T3 keeps your threads and running tasks. Loopy keeps your bot chats.",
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
        } else if (showPanel) closePanel();
        return;
      }
      if (!event.metaKey && !event.ctrlKey) return;
      switch (event.key.toLowerCase()) {
        case "n":
          if (event.shiftKey) actions.task();
          else actions.newChat();
          break;
        case "k":
          if (overlay) closePanel();
          setSidebar(small);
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
    if (modal.type === "file") {
      const { file } = modal;
      const target = file.chatId ?? file.botId;
      const existing = drafts[target];
      const owner = file.engine ? engineNames[file.engine] : "Ollama";
      const blocked =
        file.engine !== bot.subscription?.engine
          ? "Switch to " + owner + " to revise this file in its original conversation."
          : existing?.text || existing?.brief || existing?.mode
            ? "Finish your draft in the original chat before revising."
            : state.replies[target] !== undefined
              ? "Wait for the current reply before revising."
              : undefined;
      return (
        <FileView
          file={file}
          messages={local.messages}
          close={close}
          blocked={blocked}
          revise={(item) => {
            actions.openChat(item.botId, item.chatId);
            updateDraft(target, {
              text: "Revise " + item.document.name + ". ",
              brief: item.document,
            });
            close();
            requestAnimationFrame(() => document.getElementById("chat-input")?.focus());
          }}
        />
      );
    }
    if (modal.type === "chat-model" || modal.type === "subscription")
      return (
        <ChatModelDialog
          bot={bot}
          close={close}
          suggest={modal.type === "subscription" ? "codex" : undefined}
        />
      );
    if (modal.type === "bot") {
      const target = modal.bot;
      return (
        <Dialog title={target ? "Bot settings" : "New bot"} close={close}>
          <BotEditor
            state={state}
            bot={target}
            canDelete={!!target && local.bots.length > 1}
            onSave={async (next) => {
              await run({ type: "saveBot", bot: next });
              close();
            }}
            onDelete={() =>
              target &&
              actions.confirm(
                "Delete " +
                  target.name +
                  " and its messages, notes and thread links? The threads remain in T3.",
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
    if (modal.type === "bookmarks")
      return <SavedReplies state={state} bot={bot} actions={actions} close={close} />;
    if (modal.type === "apps") {
      const status = {
        connected: host.label || "Connected",
        connecting: "Connecting…",
        disconnected: "Connect a coding workspace",
        expired: "Sign in again",
        offline: "Offline",
      }[host.state];
      return (
        <Dialog title="Apps" close={close}>
          <div className="stack app-list">
            <button className="thread-result" onClick={actions.connect}>
              <Monitor />
              <span>
                T3 Code<small>{status}</small>
              </span>
              <ChevronRight />
            </button>
            <button className="thread-result" onClick={actions.model}>
              <MessageCircle />
              <span>
                Chat models
                <small>
                  {bot.name} · {modelLabel(bot)}
                </small>
              </span>
              <ChevronRight />
            </button>
            <p className="hint">
              Use ChatGPT through Codex, Claude Code or local Ollama for your bot. T3 receives only
              the tasks and replies you send it.
            </p>
          </div>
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
            <button className="secondary" onClick={actions.model}>
              Chat model · {modelLabel(bot)}
            </button>
            <button className="secondary" onClick={actions.profile}>
              Edit {bot.name}
            </button>
            <p className="hint">
              Chats are saved on this Mac. Your chosen provider processes your messages. Linked
              threads live in T3.
            </p>
            <button
              className="danger"
              disabled={!local.messages.some(inChat(bot.id, chatId))}
              onClick={() =>
                actions.confirm(
                  "Clear the messages in this conversation with " +
                    bot.name +
                    "? Saved replies in this conversation will also be removed. Notes and T3 threads will stay.",
                  () => run({ type: "clear", botId: bot.id, chatId }),
                  "Clear chat",
                )
              }
            >
              Clear chat with {bot.name}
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
          title={
            modal.type === "attach"
              ? "Link a thread"
              : modal.proposalId
                ? "What T3 will see"
                : "New T3 task"
          }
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

  const feedback = (warning || state.notice) && (
    <div className="toast" role="alert">
      <span>{warning || state.notice}</span>
      <IconButton
        title="Dismiss message"
        onClick={() => (warning ? setWarning("") : send({ type: "dismissNotice" }))}
      >
        <X />
      </IconButton>
    </div>
  );
  return (
    <div
      className={
        "app theme-" +
        local.theme +
        (sidebar ? " sidebar-open" : "") +
        (showPanel ? " work-open" : "")
      }
    >
      {sidebar && (
        <button aria-label="Close sidebar" className="scrim" onClick={() => setSidebar(false)} />
      )}
      <Sidebar
        state={state}
        actions={actions}
        inert={overlay}
        settings={() => open({ type: "settings" })}
        apps={() => open({ type: "apps" })}
        newBot={() => open({ type: "bot" })}
        search={query}
        toggleSearch={() => setQuery(!query)}
      />
      <main data-face={bot.avatar} inert={(sidebar && small) || overlay}>
        <header className="titlebar">
          <div className="top-tools">
            <IconButton className="show-sidebar" title="Show bots" onClick={() => setSidebar(true)}>
              <PanelLeft />
            </IconButton>
          </div>
          <ChatMenu key={bot.id} local={local} bot={bot} actions={actions} forget={clearDraft} />
          <div className="top-tools right">
            <button
              className={"work-toggle " + signal}
              aria-label="T3 threads"
              aria-expanded={showT3}
              aria-controls={showT3 ? "work-panel" : undefined}
              onClick={showT3 ? closePanel : showThreads}
            >
              <Monitor />
              T3{signal && <i className={"signal " + signal} />}
            </button>
            <button
              className="work-toggle bot-toggle"
              aria-label="Bot details"
              data-tip="Bot details"
              aria-expanded={details}
              aria-controls={details ? "bot-panel" : undefined}
              onClick={details ? closePanel : showDetails}
            >
              <PanelRight />
            </button>
          </div>
        </header>
        {!overlay && feedback}
        <UpdateNotice state={state} actions={actions} />
        <Conversation
          key={key}
          bot={bot}
          state={state}
          actions={actions}
          start={
            drafts[key]?.text || drafts[key]?.brief || drafts[key]?.mode
              ? undefined
              : (text) => {
                  updateDraft(key, { text });
                  document.getElementById("chat-input")?.focus();
                }
          }
        />
        <Composer
          key={"input-" + key}
          bot={bot}
          state={state}
          actions={actions}
          draft={drafts[key] ?? { text: "" }}
          update={(patch, restore) => updateDraft(key, patch, restore)}
        />
      </main>
      {overlay && (
        <button className="work-scrim" aria-label="Return to chat" onClick={closePanel} />
      )}
      {details && (
        <BotPanel
          bot={bot}
          local={local}
          actions={actions}
          threads={showThreads}
          close={closePanel}
          feedback={overlay && feedback}
        />
      )}
      {showT3 && (
        <WorkPanel
          key={link?.id}
          bot={bot}
          state={state}
          actions={actions}
          link={link}
          links={links}
          close={closePanel}
          feedback={overlay && feedback}
          forget={clearDraft}
          back={() => {
            showThreads();
            send({ type: "choose", botId: bot.id, linkId: null });
          }}
        >
          {link && (
            <Composer
              bot={bot}
              link={link}
              state={state}
              actions={actions}
              draft={drafts[link.id] ?? { text: "" }}
              update={(patch, restore) => updateDraft(link.id, patch, restore)}
            />
          )}
        </WorkPanel>
      )}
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
