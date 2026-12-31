import type { BotConnectorApp, EnvironmentId } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { CircleCheckIcon, SearchIcon } from "lucide-react";
import { useRef, useState } from "react";
import { DialogPopup, DialogTitle } from "../ui/dialog";
import { type AppId, AppMark } from "./AppMark";
import { BotAvatar } from "./BotAvatar";
import { GoogleAccess } from "./GoogleAccess";
import { connectorAppNames } from "./connectorApps";
import { openBotPanel } from "./botPanel";
import { useBots } from "./useBots";
import { googleSourcesFor, useBriefAccess } from "./useBriefAccess";

export function AppCatalog({
  environmentId,
  botId,
  selected,
  select,
  close,
}: {
  environmentId: EnvironmentId;
  botId: string;
  selected: AppId | null;
  select: (app: AppId | null) => void;
  close: () => void;
}) {
  const gt = useGT();
  const popup = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const { data, manage, host, issue } = useBots(environmentId);
  const bot = data?.bots.find((bot) => bot.id === botId && bot.enabled);
  const brief = useBriefAccess(environmentId, "profile");
  const grants = googleSourcesFor(brief.access, botId);
  const apps = [
    { id: "gmail", name: "Gmail", tip: gt("Summarize mail and draft replies."), kind: "mail" },
    { id: "calendar", name: "Google Calendar", tip: gt("See what’s coming up."), kind: "calendar" },
    { id: "slack", name: connectorAppNames.slack, tip: gt("Catch up on team conversations.") },
    { id: "github", name: connectorAppNames.github, tip: gt("Review changes and check issues.") },
    { id: "figma", name: connectorAppNames.figma, tip: gt("Look up frames and design notes.") },
    { id: "jira", name: connectorAppNames.jira, tip: gt("Look up tickets and track fixes.") },
  ] as const;
  const app = apps.find((item) => item.id === selected);
  const results = apps.filter(({ name, tip }) =>
    (name + " " + tip).toLowerCase().includes(query.trim().toLowerCase()),
  );
  function connectors(newServer?: BotConnectorApp) {
    if (!bot || !manage) return;
    close();
    openBotPanel({ environmentId, botId, tab: "connectors", ...(newServer && { newServer }) });
  }
  if (!bot || !manage)
    return (
      <DialogPopup variant="messenger">
        <DialogTitle>{gt("Connect apps")}</DialogTitle>
        <p className="messenger-dialog-body messenger-note" role="status">
          {issue || data ? gt("Bot settings are unavailable on this host.") : gt("Loading…")}
        </p>
      </DialogPopup>
    );
  if (app && "kind" in app && brief.scoped && brief.google && brief.canUseApps) {
    return (
      <GoogleAccess
        key={bot.revision}
        bot={bot}
        environmentId={environmentId}
        host={host}
        kind={app.kind}
        access={brief.access}
        failed={brief.sourceError}
        back={() => select(null)}
      />
    );
  }
  if (app) {
    const canAdd =
      !("kind" in app) && brief.host?.serverConfig?.environment.capabilities.botConnectorApps;
    return (
      <DialogPopup variant="messenger" data-chat-settings>
        <DialogTitle>{gt("App access")}</DialogTitle>
        <div className="messenger-dialog-body">
          <div className="flex flex-col items-center text-center">
            <AppMark app={app.id} size={36} />
            <h2 className="mt-2 text-lg font-semibold tracking-tight">{app.name}</h2>
            <p className="messenger-note mt-1 mb-1.75">{app.tip}</p>
          </div>
          <p className="messenger-note mt-3">
            {gt(
              "Choose which tools this bot can use with Codex or Claude Code. Save the bot to apply access.",
            )}
          </p>
          <div className="messenger-actions">
            <button type="button" onClick={() => select(null)}>
              {gt("Back")}
            </button>
            {canAdd ? (
              <button type="button" className="messenger-solid" onClick={() => connectors(app.id)}>
                {gt("Add MCP server")}
              </button>
            ) : (
              <button type="button" className="messenger-solid" onClick={() => connectors()}>
                {gt("MCP servers")}
              </button>
            )}
          </div>
        </div>
      </DialogPopup>
    );
  }
  return (
    <DialogPopup variant="messenger" data-app-catalog ref={popup} initialFocus={popup}>
      <DialogTitle>{gt("Connect apps")}</DialogTitle>
      <div className="messenger-dialog-body @container/catalog flex flex-col gap-3 text-sm">
        <div className="flex items-center gap-2.25">
          <BotAvatar avatar={bot} size={22} />
          <span className="min-w-0 truncate">
            <T>
              App access for{" "}
              <strong>
                <Var>{bot.name}</Var>
              </strong>
            </T>
          </span>
        </div>
        <label className="-mx-0.5 flex min-h-10.5 items-center gap-1.75 rounded-full border-2 border-transparent bg-(--chat-field) bg-clip-padding px-3.25 focus-within:border-(--chat-focus)">
          <SearchIcon size={16} className="shrink-0 text-(--chat-sub)" strokeWidth={1.65} />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            aria-label={gt("Search apps or tasks")}
            placeholder={gt("Search apps or tasks")}
            className="min-w-0 flex-1 outline-none placeholder:text-(--chat-faint)"
          />
        </label>
        <div className="grid grid-cols-1 gap-x-3.25 gap-y-2.5 @min-[34rem]/catalog:grid-cols-2">
          {results.map((item) => {
            const { id, name, tip } = item;
            const connected = "kind" in item && grants.some((grant) => grant.kind === item.kind);
            return (
              <button
                type="button"
                className="messenger-list-item"
                key={id}
                onClick={() => select(id)}
                aria-label={name + " · " + (connected ? gt("Review access") : gt("Connect"))}
              >
                <AppMark app={id} size={22} />
                <span className="min-w-0 flex-1 wrap-anywhere">
                  <strong>{name}</strong>
                  <span className="mt-0.5 block text-xs text-(--chat-faint)">
                    {connected ? gt("Read only") : tip}
                  </span>
                </span>
                {connected ? (
                  <CircleCheckIcon size={16} className="text-(--chat-green)" />
                ) : (
                  <span className="rounded-full bg-(--chat-field) px-2.5 py-1.5 text-xs text-(--chat-sub)">
                    {gt("Connect")}
                  </span>
                )}
              </button>
            );
          })}
          {!results.length && (
            <p className="messenger-note" role="status">
              {gt("No matching apps")}
            </p>
          )}
        </div>
        <div className="messenger-note flex items-center justify-between gap-2">
          <span className="min-w-0 wrap-anywhere">{host}</span>
          <button
            type="button"
            className="shrink-0 cursor-pointer hover:underline"
            onClick={() => connectors()}
          >
            {gt("MCP servers")}
          </button>
        </div>
      </div>
    </DialogPopup>
  );
}
