import type { BotConnectorApp, ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { CircleCheckIcon, SearchIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { AppHeader } from "./AppHeader";
import { AppToolAccess } from "./AppToolAccess";
import { DialogPopup, DialogTitle } from "../ui/dialog";
import { type AppId, AppMark } from "./AppMark";
import { BotAvatar } from "./BotAvatar";
import { GoogleAccess } from "./GoogleAccess";
import { connectorAppNames } from "./connectorApps";
import { openBotPanel } from "./botPanel";
import { useConnectorIssue } from "./useConnectorIssue";
import { useBots } from "./useBots";
import { googleSourcesFor, useBriefAccess } from "./useBriefAccess";

export function AppCatalog({
  chatRef,
  botId,
  selected,
  select,
  close,
}: {
  chatRef: ScopedThreadRef;
  botId: string;
  selected: AppId | null;
  select: (app: AppId | null) => void;
  close: () => void;
}) {
  const gt = useGT();
  const { environmentId } = chatRef;
  const popup = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const { data, manage, host, issue } = useBots(environmentId);
  const bot = data?.bots.find((bot) => bot.id === botId && bot.enabled);
  const connectorIssue = useConnectorIssue(chatRef, bot);
  const brief = useBriefAccess(environmentId, "profile");
  const grants = googleSourcesFor(brief.access, botId);
  const googleReady = brief.scoped && brief.google && brief.canUseApps;
  const googleUnavailable =
    !googleReady ||
    brief.sourceError ||
    (brief.access !== null && (!brief.access.google || brief.access.google.unavailable));
  const supportsApps = brief.host?.serverConfig?.environment.capabilities.botConnectorApps;
  const servers = supportsApps && data ? data.connectors.filter((server) => server.app) : [];
  const details = useEnvironmentQuery(
    servers.length && bot && manage
      ? serverEnvironment.botsGet({ environmentId, input: { id: bot.id } })
      : null,
  );
  const profile =
    !details.error &&
    details.isSuccess &&
    details.data?.enabled &&
    !details.data.membership &&
    details.data.id === bot?.id &&
    details.data.revision === bot.revision
      ? details.data
      : null;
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
  if (app && "kind" in app && googleReady) {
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
  if (app && !("kind" in app)) {
    const canAdd = supportsApps;
    const matching = servers.filter((server) => server.app === app.id);
    if (canAdd && matching.length)
      return (
        <AppToolAccess
          key={JSON.stringify([environmentId, bot.id, bot.revision, app.id])}
          app={app}
          profile={profile}
          issue={connectorIssue}
          failed={!!details.error}
          environmentId={environmentId}
          servers={matching}
          host={host}
          add={() => connectors(app.id)}
          back={() => select(null)}
        />
      );
    return (
      <DialogPopup variant="messenger" data-chat-settings data-app-access>
        <DialogTitle>{gt("App access")}</DialogTitle>
        <div className="messenger-dialog-body">
          <div className="flex flex-col gap-3">
            <AppHeader {...app} />
            <div className="messenger-field wrap-anywhere">
              {gt("MCP servers")} · {host}
              <div className="mt-1.5 flex min-h-10 items-center rounded-xl bg-(--chat-field) px-3 text-sm font-normal">
                {gt("Not connected")}
              </div>
            </div>
            <div>
              <p className="mt-0.75 mb-1.75 px-2.5 text-xs font-semibold text-(--chat-faint)">
                {gt("Permissions for {name}", { name: bot.name })}
              </p>
              <div className="profile-card">
                <p className="px-2.5 py-2.5">{gt("No tools available")}</p>
              </div>
            </div>
            <p className="messenger-note">
              {gt(
                "Connect a server, then choose which tools to allow. Tool access requires Codex or Claude Code.",
              )}
            </p>
          </div>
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
  const linked = servers.flatMap((server) => {
    const grant = profile?.grants.find((grant) => grant.id === server.id);
    return grant?.tools.length
      ? [{ app: server.app, name: server.name, stale: grant.revision !== server.revision }]
      : [];
  });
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
            className="min-w-0 flex-1 outline-hidden placeholder:text-(--chat-faint)"
          />
        </label>
        <div className="grid grid-cols-1 gap-x-3.25 gap-y-2.5 @min-[34rem]/catalog:grid-cols-2">
          {results.map((item) => {
            const { id, name, tip } = item;
            const google = "kind" in item ? grants.find((grant) => grant.kind === item.kind) : null;
            const unavailable = "kind" in item && googleUnavailable;
            const loading = "kind" in item && !unavailable && !brief.access;
            const granted = linked.filter((server) => server.app === id);
            const stale = granted.some((server) => server.stale);
            const names = granted.map((server) => server.name).join(", ");
            const connected = !!google || granted.length > 0;
            const review = google?.denied || (granted.length > 0 && (!!connectorIssue || stale));
            const action = unavailable
              ? gt("Unavailable")
              : loading
                ? gt("Checking…")
                : review
                  ? gt("Check access")
                  : connected
                    ? gt("Review access")
                    : gt("Connect");
            const access = google?.denied
              ? gt("Access denied")
              : brief.canReviewMail && google?.canWrite
                ? gt("Read · Ask before writing")
                : gt("Read only");
            return (
              <button
                type="button"
                className="messenger-list-item"
                key={id}
                onClick={() => select(id)}
                disabled={unavailable || loading}
                aria-label={name + " · " + action}
                aria-description={
                  google && !unavailable ? google.account + " · " + access : names || undefined
                }
              >
                <AppMark app={id} size={22} />
                <span className="min-w-0 flex-1 wrap-anywhere">
                  <strong>{name}</strong>
                  <span className="mt-0.5 block text-xs text-(--chat-faint)">
                    {google && !unavailable ? (
                      <>
                        <bdi className="block truncate">{google.account}</bdi>
                        <span>{access}</span>
                      </>
                    ) : names ? (
                      <bdi className="block truncate">{names}</bdi>
                    ) : (
                      tip
                    )}
                  </span>
                </span>
                {connected && !unavailable && !review ? (
                  <CircleCheckIcon size={16} className="text-(--chat-green)" />
                ) : (
                  <span className="rounded-full bg-(--chat-field) px-2.5 py-1.5 text-xs text-(--chat-sub)">
                    {action}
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
