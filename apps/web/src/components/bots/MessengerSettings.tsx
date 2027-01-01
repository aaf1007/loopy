import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ChevronRightIcon, EllipsisIcon, PlugIcon, Settings2Icon } from "lucide-react";
import { useRef, useState } from "react";
import { isElectron } from "~/env";
import { updateClientSettings, useClientSettings } from "~/hooks/useSettings";
import { useTheme } from "~/hooks/useTheme";
import { shortcutLabelForCommand } from "~/keybindings";
import { isMacPlatform } from "~/lib/utils";
import { primaryServerKeybindingsAtom, serverEnvironment } from "~/state/server";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { Tooltip, TooltipTrigger, TooltipPopup } from "../ui/tooltip";
import { BotSidebarFilter } from "./BotSidebarFilter";
import { MessengerSwitch } from "./MessengerSwitch";
import type { AppId } from "./AppMark";
import { AppCatalog } from "./AppCatalog";
import {
  type MessengerDialog,
  messengerDialogAtom,
  openBotPanel,
  showAppCatalog,
  showMessengerSettings,
} from "./botPanel";
import { useBots } from "./useBots";

const close = () => showMessengerSettings(false);

type ChatTarget = { chatRef: ScopedThreadRef; botId: string };

function ChatPreferences({ chatRef: { environmentId }, botId }: ChatTarget) {
  const gt = useGT();
  const popup = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const { appearanceMode, setAppearanceMode } = useTheme();
  const layout = useClientSettings((settings) => settings.botSidebar);
  const [error, setError] = useState(false);
  const { data, manage } = useBots(environmentId);
  const bot = data?.bots.find((bot) => bot.id === botId && bot.enabled);
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId));
  const provider = providers?.find((entry) => entry.instanceId === bot?.modelSelection?.instanceId);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const terminal = shortcutLabelForCommand(keybindings, "terminal.toggle");
  const search = shortcutLabelForCommand(keybindings, "commandPalette.toggle");
  const modes = { dark: gt("Dark"), light: gt("Light"), system: gt("System") };
  const change = (botSidebar: typeof layout) => {
    setError(false);
    void updateClientSettings({ botSidebar }).catch(() => setError(true));
  };
  function editProfile() {
    if (!bot || !manage) return;
    close();
    openBotPanel({ environmentId, botId: bot.id, tab: "profile" });
  }
  return (
    <DialogPopup variant="messenger" data-chat-settings ref={popup} initialFocus={popup}>
      <DialogTitle>{gt("Settings")}</DialogTitle>
      <Tooltip>
        <TooltipTrigger
          render={
            <button type="button" className="messenger-icon absolute end-13 top-3.75 size-8" />
          }
          aria-label={gt("All settings")}
          onClick={() => {
            close();
            void navigate({ to: "/settings" });
          }}
        >
          <EllipsisIcon size={17} />
        </TooltipTrigger>
        <TooltipPopup>{gt("All settings")}</TooltipPopup>
      </Tooltip>
      <div className="messenger-dialog-body">
        <div className="flex flex-col gap-3">
          <h3>{gt("Appearance")}</h3>
          <div className="messenger-segments" role="group" aria-label={gt("Appearance")}>
            {(["dark", "light", "system"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={appearanceMode === mode}
                onClick={() => setError(!setAppearanceMode(mode))}
              >
                {modes[mode]}
              </button>
            ))}
          </div>
          <div className="profile-card">
            <MessengerSwitch
              label={gt("Separate bots and coding agents")}
              detail={gt("Group the conversation list by type.")}
              checked={layout !== "combined"}
              change={(checked) => change(checked ? "grouped" : "combined")}
            />
            {layout !== "combined" && (
              <div className="messenger-field mt-1.5 flex flex-col border-t border-(--chat-line) px-2.5 pt-3 pb-2.5">
                {gt("Show in sidebar")}
                <BotSidebarFilter botSidebar={layout} change={change} compact />
              </div>
            )}
          </div>
          {error && (
            <p role="alert" className="text-sm text-(--chat-red)">
              {gt("Could not save this setting.")}
            </p>
          )}
          <p className="messenger-note">
            {gt(
              "You can still search every chat. Changing this view keeps your current conversation open.",
            )}
          </p>
          {bot && manage && (
            <>
              <h3>{gt("Connections")}</h3>
              <div className="profile-card">
                <button className="messenger-list-item" type="button" onClick={showAppCatalog}>
                  <PlugIcon size={17} />
                  <span className="min-w-0 flex-1 truncate">
                    {gt("Apps for {name}", { name: bot.name })}
                  </span>
                  <ChevronRightIcon size={15} />
                </button>
                <button className="messenger-list-item" type="button" onClick={editProfile}>
                  <Settings2Icon size={17} />
                  <span className="flex-1">{gt("Model provider")}</span>
                  <span className="messenger-note max-w-1/2 truncate">
                    {provider?.displayName ?? bot.modelSelection?.instanceId ?? gt("Set up")}
                  </span>
                  <ChevronRightIcon size={15} />
                </button>
              </div>
            </>
          )}
          <p className="messenger-note">
            {[
              terminal && gt("{shortcut} for the terminal in coding chats", { shortcut: terminal }),
              search && gt("{shortcut} to search", { shortcut: search }),
              isElectron && isMacPlatform(navigator.platform) && gt("⌘, for Settings"),
              gt("Esc to close"),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <button className="messenger-solid mt-4.25 ms-auto flex" type="button" onClick={close}>
          {gt("Done")}
        </button>
      </div>
    </DialogPopup>
  );
}

function ChatDialog({ view, ...target }: ChatTarget & { view: MessengerDialog }) {
  const [selected, select] = useState<AppId | null>(null);
  return (
    <Dialog
      open
      onOpenChange={(open, details) => {
        if (open) return;
        if (view !== "settings" && selected) {
          details.cancel();
          select(null);
          return;
        }
        if (view === "settings-apps") details.cancel();
        showMessengerSettings(view === "settings-apps");
      }}
    >
      {view === "settings" ? (
        <ChatPreferences {...target} />
      ) : (
        <AppCatalog {...target} selected={selected} select={select} close={close} />
      )}
    </Dialog>
  );
}

export function MessengerSettings(props: ChatTarget) {
  const view = useAtomValue(messengerDialogAtom);
  if (!view) return null;
  return (
    <ChatDialog
      key={JSON.stringify([props.chatRef.environmentId, props.chatRef.threadId, props.botId])}
      {...props}
      view={view}
    />
  );
}
