import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { EllipsisIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import type { DraftSessionState } from "~/composerDraftStore";
import { cn } from "~/lib/utils";
import { useEnvironments } from "~/state/environments";
import {
  PROJECTS_LAYOUT_LABEL_CLASS_NAME,
  ProjectsHeadingIconButton,
} from "../sidebar/SidebarProjectsLayout";
import { toastManager } from "../ui/toast";
import { Button } from "../ui/button";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { BotAvatar } from "./BotAvatar";
import { openBotPanel } from "./botPanel";
import { useBotChat, useBots, useBotWrite } from "./useBots";

export function SidebarBots({
  active,
  draft,
}: {
  active: ScopedThreadRef | null;
  draft: DraftSessionState | null;
}) {
  const { environments } = useEnvironments();
  const capable = environments.filter((entry) => entry.serverConfig?.environment.capabilities.bots);
  return capable.map(({ environmentId, label, serverConfig }) => (
    <HostBots
      key={environmentId}
      environmentId={environmentId}
      label={capable.length > 1 ? label : null}
      active={active}
      draftHome={draft?.environmentId === environmentId && draft.bot?.home ? draft.bot.id : null}
      homeAvailable={!!serverConfig?.scratchWorkspaceRoot}
    />
  ));
}

function HostBots({
  environmentId,
  label,
  active,
  draftHome,
  homeAvailable,
}: {
  draftHome: string | null;
  homeAvailable: boolean;
  environmentId: EnvironmentId;
  label: string | null;
  active: ScopedThreadRef | null;
}) {
  const gt = useGT();
  const { data, manage, available, error: queryError, refresh } = useBots(environmentId);
  const { save, saving, error } = useBotWrite(environmentId);
  const openChat = useBotChat(environmentId);
  const [expanded, setExpanded] = useState(true);
  const [opening, setOpening] = useState(false);
  if (!available || (!manage && !data?.bots.length)) return null;
  const heading = label ? gt("Bots · {host}", { host: label }) : gt("Bots");
  const newBot = gt("New bot");
  const bots = data?.bots ?? [];
  const create = () => {
    setExpanded(true);
    openBotPanel({ environmentId });
  };
  return (
    <section className="mx-0.5 mb-1" aria-label={heading} data-testid="sidebar-bots">
      <div className="flex items-center gap-1">
        {bots.length ? (
          <CollapsibleSectionHeader expanded={expanded} onClick={() => setExpanded(!expanded)}>
            <span className={PROJECTS_LAYOUT_LABEL_CLASS_NAME}>{heading}</span>
          </CollapsibleSectionHeader>
        ) : (
          <button
            className="h-8 min-w-0 flex-1 cursor-pointer truncate rounded-md px-2 text-left text-xs font-medium text-sidebar-muted-foreground hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            type="button"
            onClick={create}
          >
            <span className={PROJECTS_LAYOUT_LABEL_CLASS_NAME}>{heading}</span>
          </button>
        )}
        {manage && (
          <ProjectsHeadingIconButton label={newBot} onClick={create}>
            <PlusIcon />
          </ProjectsHeadingIconButton>
        )}
      </div>
      {expanded &&
        bots.map((bot) => {
          const selected =
            draftHome === bot.id ||
            (active?.environmentId === environmentId && active.threadId === bot.homeThreadId);
          const canOpen = !!bot.homeThreadId || (bot.enabled && homeAvailable);
          const target = { environmentId, botId: bot.id };
          const launch = async (destination: "home" | "chat") => {
            if (opening) return;
            setOpening(true);
            try {
              await openChat(bot, destination);
            } catch {
              toastManager.add({ type: "error", title: gt("Bot unavailable") });
            }
            setOpening(false);
          };
          return (
            <div
              key={bot.id}
              className={cn(
                "group/bot flex h-8 min-w-0 items-center rounded-(--control-radius) pe-1",
                selected ? "bg-sidebar-row-active" : "hover:bg-sidebar-row-hover",
              )}
            >
              <button
                type="button"
                disabled={opening || (!canOpen && !manage)}
                aria-current={selected ? "page" : undefined}
                aria-label={
                  canOpen
                    ? gt("Open {name} Home", { name: bot.name })
                    : gt("Edit {name}", { name: bot.name })
                }
                className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-(--control-radius) ps-2.5 pe-1 text-left text-sm text-sidebar-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-60"
                onClick={() => (canOpen ? void launch("home") : openBotPanel(target))}
              >
                <BotAvatar avatar={bot.avatar} size={21} />
                <span className="min-w-0 truncate">{bot.name}</span>
                {!bot.enabled ? (
                  <span className="text-xs text-sidebar-muted-foreground">{gt("Disabled")}</span>
                ) : bot.needsReview ? (
                  <span className="ms-auto text-xs text-warning-foreground">{gt("Review")}</span>
                ) : bot.pending > 0 && manage ? (
                  <span
                    aria-label={gt("Memory suggestions")}
                    className="ms-auto text-xs text-sidebar-muted-foreground"
                  >
                    {bot.pending}
                  </span>
                ) : null}
              </button>
              <div className="opacity-0 group-focus-within/bot:opacity-100 group-hover/bot:opacity-100 has-data-popup-open:opacity-100 pointer-coarse:opacity-100">
                <Menu>
                  <MenuTrigger
                    render={
                      <Button
                        size="icon-xs"
                        variant="ghost-muted"
                        aria-label={gt("Options for {name}", { name: bot.name })}
                      />
                    }
                  >
                    <EllipsisIcon />
                  </MenuTrigger>
                  <MenuPopup align="start">
                    {!homeAvailable && (
                      <MenuItem disabled>{gt("Select this bot in a project chat.")}</MenuItem>
                    )}
                    <MenuItem
                      disabled={!bot.enabled || !homeAvailable || opening}
                      onClick={() => void launch("chat")}
                    >
                      {gt("New chat")}
                    </MenuItem>
                    {manage && (
                      <>
                        <MenuSeparator />
                        <MenuItem onClick={() => openBotPanel(target)}>{gt("Edit bot")}</MenuItem>
                        <MenuItem onClick={() => openBotPanel({ ...target, tab: "memory" })}>
                          {gt("Memory", { $context: "saved bot notes" })}
                        </MenuItem>
                        <MenuItem onClick={() => openBotPanel({ ...target, tab: "connectors" })}>
                          {gt("Connectors")}
                        </MenuItem>
                        <MenuSeparator />
                        <MenuItem
                          disabled={saving}
                          onClick={() =>
                            void save({
                              type: "enable",
                              id: bot.id,
                              revision: bot.revision,
                              enabled: !bot.enabled,
                            })
                          }
                        >
                          {bot.enabled ? gt("Disable bot") : gt("Restore bot")}
                        </MenuItem>
                      </>
                    )}
                  </MenuPopup>
                </Menu>
              </div>
            </div>
          );
        })}
      {(queryError || error) && (
        <div role="alert" className="px-2 text-xs text-destructive-foreground">
          {error || queryError}
          {queryError && (
            <Button variant="link" size="xs" onClick={refresh}>
              {gt("Retry")}
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
