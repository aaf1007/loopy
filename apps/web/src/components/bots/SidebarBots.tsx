import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { BotSummary, EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { EllipsisIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import type { DraftSessionState } from "~/composerDraftStore";
import { cn } from "~/lib/utils";
import { useQuietThreadShell } from "~/state/entities";
import { useEnvironments } from "~/state/environments";
import { useUiStateStore } from "~/uiStateStore";
import {
  hasUnseenCompletion,
  resolveSidebarRowStatus,
  resolveThreadLastVisitedAt,
} from "../Sidebar.logic";
import { projectsLayoutDot } from "../sidebar/projectsLayout.logic";
import { ProjectsLayoutStatusDot } from "../sidebar/ProjectsLayoutStatusDot";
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
import { botKey, type BotRef, type BotTeam } from "./botTeams";
import { useBotMember, useBots, useBotWrite, useOpenBotHome } from "./useBots";
import { useActiveBotTeam } from "./useBotTeam";

type SidebarBotProps = {
  active: ScopedThreadRef | null;
  draft: DraftSessionState | null;
};

export function SidebarBots(props: SidebarBotProps) {
  const team = useActiveBotTeam();
  return team ? (
    <ProfileBots key={team.profile.id} name={team.profile.name} members={team.members} {...props} />
  ) : (
    <AllBots {...props} />
  );
}

function ProfileBots({
  name,
  members,
  ...props
}: SidebarBotProps & { name: string; members: BotTeam }) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(true);
  const [showAll, setShowAll] = useState(false);
  const heading = gt("Bots · {profile}", { profile: name });
  return (
    <section className="mx-0.5 mb-1" aria-label={heading} data-testid="sidebar-bots">
      <div className="flex items-center gap-1">
        <CollapsibleSectionHeader expanded={expanded} onClick={() => setExpanded(!expanded)}>
          <span className={PROJECTS_LAYOUT_LABEL_CLASS_NAME}>{heading}</span>
        </CollapsibleSectionHeader>
        <Button
          size="xs"
          variant="ghost-muted"
          onClick={() => {
            setShowAll(!showAll);
            setExpanded(true);
          }}
        >
          {showAll ? gt("Profile team") : gt("All bots")}
        </Button>
      </div>
      {expanded &&
        (showAll ? (
          <AllBots {...props} />
        ) : (
          members.map((member) => <TeamBot key={botKey(member)} member={member} {...props} />)
        ))}
    </section>
  );
}

function TeamBot({ member, ...props }: SidebarBotProps & { member: BotRef }) {
  const resolve = useMessages();
  const { bot, host, issue, manage, homeAvailable } = useBotMember(member);
  if (!bot)
    return (
      <div className="px-2.5 py-1 text-xs text-sidebar-muted-foreground">
        <div className="truncate">{host}</div>
        {issue && resolve(issue)}
      </div>
    );
  return (
    <SidebarBot
      {...props}
      environmentId={member.environmentId}
      bot={bot}
      host={host}
      manage={manage}
      homeAvailable={homeAvailable}
    />
  );
}

function AllBots({ active, draft }: SidebarBotProps) {
  const { environments } = useEnvironments();
  const capable = environments.filter((entry) => entry.serverConfig?.environment.capabilities.bots);
  return capable.map(({ environmentId, label, serverConfig }) => (
    <HostBots
      key={environmentId}
      environmentId={environmentId}
      label={capable.length > 1 ? label : null}
      active={active}
      draft={draft}
      homeAvailable={!!serverConfig?.scratchWorkspaceRoot}
    />
  ));
}

function HostBots({
  environmentId,
  label,
  active,
  draft,
  homeAvailable,
}: {
  draft: DraftSessionState | null;
  homeAvailable: boolean;
  environmentId: EnvironmentId;
  label: string | null;
  active: ScopedThreadRef | null;
}) {
  const gt = useGT();
  const { data, manage, available, error: queryError, refresh } = useBots(environmentId);
  const [expanded, setExpanded] = useState(true);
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
        bots.map((bot) => (
          <SidebarBot
            key={bot.id}
            bot={bot}
            environmentId={environmentId}
            active={active}
            draft={draft}
            manage={manage}
            homeAvailable={homeAvailable}
          />
        ))}
      {queryError && (
        <div role="alert" className="px-2 text-xs text-destructive-foreground">
          {queryError}
          <Button variant="link" size="xs" onClick={refresh}>
            {gt("Retry")}
          </Button>
        </div>
      )}
    </section>
  );
}

function SidebarBot({
  bot,
  environmentId,
  host,
  active,
  draft,
  manage,
  homeAvailable,
}: SidebarBotProps & {
  bot: BotSummary;
  environmentId: EnvironmentId;
  host?: string;
  manage: boolean;
  homeAvailable: boolean;
}) {
  const gt = useGT();
  const { save, saving, error } = useBotWrite(environmentId);
  const openHome = useOpenBotHome(environmentId);
  const [opening, setOpening] = useState(false);
  const selected =
    (draft?.environmentId === environmentId && draft.bot?.home && draft.bot.id === bot.id) ||
    (active?.environmentId === environmentId && active.threadId === bot.homeThreadId);
  const canOpen = !!bot.homeThreadId || (bot.enabled && homeAvailable);
  const target = { environmentId, botId: bot.id };
  const launch = async () => {
    if (opening) return;
    setOpening(true);
    try {
      await openHome(bot);
    } catch {
      toastManager.add({ type: "error", title: gt("Bot unavailable") });
    }
    setOpening(false);
  };
  return (
    <>
      <div
        className={cn(
          "group/bot flex h-8 min-w-0 items-center rounded-(--control-radius) pe-1",
          selected ? "bg-sidebar-row-active" : "hover:bg-sidebar-row-hover",
        )}
      >
        <button
          type="button"
          disabled={opening || (!canOpen && !manage)}
          aria-current={selected ? "page" : undefined}
          aria-description={host}
          aria-label={
            canOpen
              ? gt("Open {name} Home", { name: bot.name })
              : gt("Edit {name}", { name: bot.name })
          }
          className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-(--control-radius) ps-2.5 pe-1 text-left text-sm text-sidebar-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-60"
          onClick={() => (canOpen ? void launch() : openBotPanel(target))}
        >
          <BotAvatar avatar={bot.avatar} size={21} />
          <span className="min-w-0 truncate">{bot.name}</span>
          {host && (
            <span className="min-w-0 truncate text-xs text-sidebar-muted-foreground">{host}</span>
          )}
          <span className="ms-auto flex shrink-0 items-center gap-1.5">
            {!bot.enabled ? (
              <span className="text-xs text-sidebar-muted-foreground">{gt("Disabled")}</span>
            ) : bot.needsReview ? (
              <span className="text-xs text-warning-foreground">{gt("Review")}</span>
            ) : bot.pending > 0 && manage ? (
              <span
                aria-label={gt("Memory suggestions")}
                className="text-xs text-sidebar-muted-foreground"
              >
                {bot.pending}
              </span>
            ) : null}
            {bot.homeThreadId && (
              <HomeStatus environmentId={environmentId} threadId={bot.homeThreadId} />
            )}
          </span>
        </button>
        {(manage || !homeAvailable) && (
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
                {manage && (
                  <>
                    {!homeAvailable && <MenuSeparator />}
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
        )}
      </div>
      {error && (
        <div role="alert" className="px-2 text-xs text-destructive-foreground">
          {error}
        </div>
      )}
    </>
  );
}

/** What the bot's Home needs, marked as a Projects layout thread row would mark it. */
function HomeStatus({
  environmentId,
  threadId,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
}) {
  const gt = useGT();
  const ref = scopeThreadRef(environmentId, threadId);
  const thread = useQuietThreadShell(ref);
  const localLastVisitedAt = useUiStateStore(
    (state) => state.threadLastVisitedAtById[scopedThreadKey(ref)],
  );
  if (thread === null) return null;
  const lastVisitedAt = resolveThreadLastVisitedAt(thread.lastVisitedAt, localLastVisitedAt);
  const dot = projectsLayoutDot({
    status: resolveSidebarRowStatus({ ...thread, lastVisitedAt }),
    isUnread: hasUnseenCompletion({ ...thread, lastVisitedAt }),
    isWoke: false,
  });
  if (dot === null) return null;
  const label =
    dot === "working"
      ? gt("Working", { $context: "thread status" })
      : dot === "failed"
        ? gt("Failed", { $context: "thread status" })
        : dot === "attention"
          ? gt("Needs your attention")
          : gt("Done", { $context: "thread status" });
  return <ProjectsLayoutStatusDot dot={dot} label={label} />;
}
