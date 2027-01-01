import {
  homeJob,
  homeTeamProgress,
  botGroups,
  attentionFor,
  type HomeJob,
  type HomeJobStatus,
  type Visibility,
} from "@t3tools/client-runtime/bot-jobs";
import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isCodingAgent, teamJobActive } from "@t3tools/contracts";
import type {
  BotDirectory,
  BotSummary,
  EnvironmentId,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { formatDayAwareTimestamp } from "~/timestampFormat";
import { useClientSettings } from "~/hooks/useSettings";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useGT } from "gt-react";
import { EllipsisIcon, PlusIcon, SearchIcon } from "lucide-react";
import { useId, useState } from "react";
import { composerTargetKey, type DraftSessionState } from "~/composerDraftStore";
import { briefHintAtom, useDraftPreview } from "./draftPreview";
import { openCommandPalette } from "~/commandPaletteBus";
import { cn } from "~/lib/utils";
import { useQuietThreadShell } from "~/state/entities";
import { useEnvironment, useEnvironments } from "~/state/environments";
import { environmentThreadShells } from "~/state/threads";
import { useUiStateStore } from "~/uiStateStore";
import type { SidebarThreadSummary } from "~/types";
import { resolveSidebarRowActivity } from "../Sidebar.logic";
import { projectsLayoutDot } from "../sidebar/projectsLayout.logic";
import { ProjectsLayoutStatusDot } from "../sidebar/ProjectsLayoutStatusDot";
import { ProjectsHeadingIconButton } from "../sidebar/SidebarProjectsLayout";
import { useSidebar } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { Button } from "../ui/button";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { useDailyCheckLabels, useCanWatch } from "./useProjectWatch";
import { useCanWeekday } from "./useWeekday";
import { useCanRepair } from "./useProjectRepairs";
import { useCanFix } from "./usePrivateFix";
import {
  AgentChats,
  AgentStatus,
  useAgentChats,
  useOpenAgentChat,
  type AgentChat,
} from "./AgentChats";
import { BotAvatar } from "./BotAvatar";
import { openBotPanel, openChatList, startCodingProject } from "./botPanel";
import { useBots, useBotWrite, useOpenBotHome } from "./useBots";

type SidebarBotProps = {
  active: ScopedThreadRef | null;
  draft: DraftSessionState | null;
};

export function SidebarBots({ active, draft }: SidebarBotProps) {
  const { environments } = useEnvironments();
  const capable = environments.filter((entry) => entry.serverConfig?.environment.capabilities.bots);
  const { messenger } = useSidebar();
  return (
    <>
      {messenger && capable.length !== 1 && <MessengerHeading />}
      {capable.map(({ environmentId, label, serverConfig }) => (
        <HostBots
          key={environmentId}
          environmentId={environmentId}
          label={capable.length > 1 ? label : null}
          active={active}
          draft={draft}
          homeAvailable={!!serverConfig?.scratchWorkspaceRoot}
          hasBrief={!!serverConfig?.environment.capabilities.botBrief}
        />
      ))}
    </>
  );
}

function MessengerHeading({ create }: { create?: (() => void) | undefined }) {
  const gt = useGT();
  const { toggleSidebar, state, isMobile, setOpenMobile } = useSidebar();
  return (
    <div className="messenger-brand drag-region">
      <button
        type="button"
        className="me-auto cursor-pointer truncate rounded-md"
        aria-label={gt("Toggle main sidebar")}
        aria-hidden={state === "collapsed"}
        data-tour="sidebar-toggle"
        onClick={toggleSidebar}
      >
        Loopy
      </button>
      <button
        type="button"
        className="messenger-icon"
        aria-label={gt("Search chats")}
        onClick={() => {
          if (isMobile) setOpenMobile(false);
          openChatList("search");
        }}
      >
        <SearchIcon size={17} strokeWidth={1.65} />
      </button>
      {create && (
        <button
          type="button"
          className="messenger-icon"
          aria-label={gt("New bot or agent")}
          onClick={create}
        >
          <PlusIcon size={20} strokeWidth={1.65} />
        </button>
      )}
    </div>
  );
}

function HostBots({
  environmentId,
  label,
  active,
  draft,
  homeAvailable,
  hasBrief,
}: {
  hasBrief: boolean;
  draft: DraftSessionState | null;
  homeAvailable: boolean;
  environmentId: EnvironmentId;
  label: string | null;
  active: ScopedThreadRef | null;
}) {
  const gt = useGT();
  const { data, manage, available, error: queryError, refresh } = useBots(environmentId);
  const showCheckouts = {
    weekday: useCanWeekday(environmentId),
    daily: useCanWatch(environmentId),
    demo: useCanFix(environmentId),
    repairs: useCanRepair(environmentId),
  };
  const supportsRoles =
    useEnvironment(environmentId)?.serverConfig?.environment.capabilities.botProjectChats;
  const { messenger } = useSidebar();
  const branded = messenger && !label;
  const attentionId = useId();
  const [savedExpanded, setExpanded] = useLocalStorage(
    `t3code:sidebar:bots-expanded:${environmentId}`,
    true,
    Schema.Boolean,
  );
  const expanded = branded || savedExpanded;
  const chatsFor = useAgentChats(environmentId, { includeHomes: true });
  const display = useClientSettings((settings) => settings.botSidebar);
  const groups = botGroups(data?.bots ?? [], display);
  const bots = groups.flatMap((group) => group.bots);
  const attentionAvatar = useCollapsedAttention({
    environmentId,
    bots: available && !expanded ? bots : undefined,
    showCheckouts,
  });
  if (!available || (!manage && !data?.bots.length)) return branded ? <MessengerHeading /> : null;
  const heading = label
    ? gt("Bots · {host}", { host: label })
    : supportsRoles
      ? gt("Chats")
      : gt("Bots");
  const newBot = supportsRoles ? gt("New bot or agent") : gt("New bot");
  const create = () => {
    setExpanded(true);
    openBotPanel({ environmentId });
  };
  return (
    <section
      className={cn(
        !messenger && "mx-0.5 mb-1.5 pb-1.5",
        !supportsRoles && "border-b border-sidebar-border/80",
      )}
      aria-label={heading}
      data-testid="sidebar-bots"
    >
      {branded ? (
        <MessengerHeading create={manage ? create : undefined} />
      ) : (
        <div className="mb-1 flex items-center gap-1">
          <div className="min-w-0 flex-1">
            <CollapsibleSectionHeader
              variant="compact"
              aria-label={heading}
              title={attentionAvatar ? [heading, gt("Needs your attention")].join(" · ") : heading}
              aria-describedby={attentionAvatar ? attentionId : undefined}
              expanded={expanded}
              onClick={() => setExpanded(!expanded)}
              accessory={
                attentionAvatar ? (
                  <span
                    id={attentionId}
                    role="img"
                    aria-label={gt("Needs you")}
                    className="flex shrink-0 items-center gap-1"
                  >
                    <BotAvatar avatar={attentionAvatar} size={17} />
                    <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />
                  </span>
                ) : undefined
              }
            >
              {heading}
            </CollapsibleSectionHeader>
          </div>
          {supportsRoles && !label && (
            <ProjectsHeadingIconButton
              label={gt("Search chats")}
              onClick={() => openCommandPalette({ query: "" })}
            >
              <SearchIcon />
            </ProjectsHeadingIconButton>
          )}
          {manage && (
            <ProjectsHeadingIconButton label={newBot} onClick={create}>
              <PlusIcon />
            </ProjectsHeadingIconButton>
          )}
        </div>
      )}
      {expanded &&
        hasBrief &&
        homeAvailable &&
        manage &&
        data &&
        !data.bots.length &&
        display !== "agents" && (
          <button
            type="button"
            onClick={() => openBotPanel({ environmentId, starter: "loopy" })}
            className="flex w-full cursor-pointer items-center gap-2 rounded-(--control-radius) px-2.5 py-1.5 text-left hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <BotAvatar avatar="Sunny" size={24} />
            <span className="min-w-0">
              <span className="block truncate text-sm text-sidebar-foreground">
                {gt("Set up Loopy")}
              </span>
              <span className="block truncate text-xs text-sidebar-muted-foreground">
                {gt("Try a morning brief")}
              </span>
            </span>
          </button>
        )}
      {expanded &&
        supportsRoles &&
        manage &&
        data &&
        !groups.length &&
        (display === "agents" || (display === "bots" && data.bots.length > 0)) && (
          <button
            type="button"
            className="flex w-full cursor-pointer items-center gap-2 rounded-xl p-2 text-left text-caption text-(--chat-sub) hover:bg-(--chat-hover)"
            onClick={display === "agents" ? () => startCodingProject(environmentId, data) : create}
          >
            <PlusIcon size={16} strokeWidth={1.65} />
            {display === "agents" ? gt("Add a coding agent") : gt("Add a bot")}
          </button>
        )}
      {expanded &&
        groups.map((group) => (
          <div key={group.kind ?? "combined"}>
            {group.kind && (
              <h3 className="truncate px-2.5 pt-2 pb-1 text-xs font-medium text-sidebar-muted-foreground">
                {group.kind === "agents" ? gt("Coding agents") : gt("Bots")}
              </h3>
            )}
            {group.bots.map((bot) => (
              <SidebarBot
                key={bot.id}
                bot={bot}
                chats={chatsFor(bot)}
                checkout={homeJob(bot, showCheckouts)}
                environmentId={environmentId}
                active={active}
                draft={draft}
                manage={manage}
                homeAvailable={homeAvailable}
              />
            ))}
          </div>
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
  chats: conversations,
  checkout,
  environmentId,
  active,
  draft,
  manage,
  homeAvailable,
}: SidebarBotProps & {
  bot: BotSummary;
  chats: readonly AgentChat[];
  checkout: HomeJob;
  environmentId: EnvironmentId;
  manage: boolean;
  homeAvailable: boolean;
}) {
  const gt = useGT();
  const { save, saving, error } = useBotWrite(environmentId);
  const openHome = useOpenBotHome(environmentId);
  const [opening, setOpening] = useState(false);
  const openChat = useOpenAgentChat();
  const current =
    draft?.environmentId === environmentId
      ? draft.threadId
      : active?.environmentId === environmentId
        ? active.threadId
        : null;
  const chats = conversations.filter((chat) => !chat.home);
  const activeChat = chats.find((chat) => chat.ref.threadId === current);
  const selected =
    (isCodingAgent(bot) && !!activeChat) ||
    (draft?.environmentId === environmentId && draft.bot?.home && draft.bot.id === bot.id) ||
    (active?.environmentId === environmentId && active.threadId === bot.homeThreadId);
  const hintId = useId();
  const chatHost =
    useEnvironment(environmentId)?.serverConfig?.environment.capabilities.botProjectChats;
  const coding = chatHost && isCodingAgent(bot);
  const progress = coding ? undefined : homeTeamProgress(bot);
  const teamActive = progress && teamJobActive(progress);
  const last = coding ? (activeChat ?? chats[0]) : undefined;
  const preview = coding
    ? selected
      ? undefined
      : last
    : conversations.find(
        (chat) => chat.home && (!bot.homeThreadId || bot.homeThreadId === chat.ref.threadId),
      );
  const previewKey = preview ? composerTargetKey(preview.draftId ?? preview.ref) : null;
  const snippet = useDraftPreview(previewKey);
  const hint = useAtomValue(briefHintAtom);
  const brief =
    selected && hint?.environmentId === environmentId && hint.botId === bot.id ? hint : null;
  const draftLabel = snippet ? gt("Draft · {text}", { text: snippet }) : null;
  const canOpen = !!last || !!bot.homeThreadId || (bot.enabled && (homeAvailable || coding));
  const target = { environmentId, botId: bot.id };
  const launch = async () => {
    if (opening) return;
    if (last) return openChat(last);
    if (coding && !bot.homeThreadId) {
      openBotPanel({ environmentId, newChatFor: bot.id });
      return;
    }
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
          "messenger-person group/bot relative my-0.5 flex min-h-[3.375rem] min-w-0 items-center rounded-xl pe-1",
          selected ? "bg-sidebar-row-active" : "hover:bg-sidebar-row-hover",
        )}
      >
        <button
          type="button"
          disabled={opening || (!canOpen && !manage)}
          aria-current={selected ? "page" : undefined}
          aria-describedby={canOpen ? hintId : undefined}
          aria-label={
            canOpen
              ? last
                ? gt("Open {name}", { name: bot.name })
                : coding && !bot.homeThreadId
                  ? gt("New chat with {name}", { name: bot.name })
                  : gt("Open {name} Home", { name: bot.name })
              : gt("Edit {name}", { name: bot.name })
          }
          className="flex min-h-[3.375rem] min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-xl ps-2.5 pe-1 text-left text-sm text-sidebar-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-60"
          onClick={() => (canOpen ? void launch() : openBotPanel(target))}
        >
          <BotAvatar avatar={bot} size={32} />
          <span className="messenger-preview flex min-w-0 flex-1 flex-col gap-0.5 py-1">
            <span className="truncate font-medium">{bot.name}</span>
            {canOpen && (
              <span id={hintId} className="flex min-w-0 flex-col">
                {brief &&
                !draftLabel &&
                !teamActive &&
                !progress?.reviewDraft &&
                !(checkout && attentionFor(checkout.status)) ? (
                  <span className="truncate text-xs text-sidebar-muted-foreground">
                    {brief.label}
                  </span>
                ) : last ? (
                  <span className="truncate text-xs text-sidebar-muted-foreground">
                    {draftLabel ??
                      gt("{count, plural, one {{count} chat} other {{count} chats}}", {
                        count: chats.length,
                      })}
                  </span>
                ) : bot.homeThreadId ? (
                  <HomeStatus
                    environmentId={environmentId}
                    threadId={bot.homeThreadId}
                    draftLabel={draftLabel}
                    checkout={checkout}
                    progress={progress}
                  />
                ) : progress && showHomeTeam(progress, checkout) ? (
                  <HomeTeamStatus progress={progress} />
                ) : checkout ? (
                  <CheckoutStatus value={checkout.status} />
                ) : (
                  <span className="truncate text-xs text-sidebar-muted-foreground">
                    {draftLabel ??
                      (bot.starter === "loopy"
                        ? gt("Start a conversation")
                        : coding || bot.starter === "bolt"
                          ? gt("Coding agent")
                          : gt("Ask {name}…", { name: bot.name }))}
                  </span>
                )}
              </span>
            )}
          </span>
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
            ) : progress?.reviewDraft || brief?.attention ? (
              <span data-chat-status="attention" role="img" aria-label={gt("Review email")} />
            ) : teamActive ? (
              <span
                data-chat-status="working"
                role="img"
                aria-label={gt("Working", { $context: "thread status" })}
              />
            ) : last ? (
              <AgentStatus chats={chats} />
            ) : null}
          </span>
        </button>
        {(manage || !homeAvailable) && (
          <div className="messenger-person-options opacity-0 group-focus-within/bot:opacity-100 group-hover/bot:opacity-100 has-data-popup-open:opacity-100 pointer-coarse:opacity-100">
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
                {coding && bot.enabled && (
                  <MenuItem onClick={() => openBotPanel({ environmentId, newChatFor: bot.id })}>
                    {gt("New chat")}
                  </MenuItem>
                )}
                {!homeAvailable && !coding && (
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
      {coding && activeChat && <AgentChats bot={bot} chats={chats} selected={activeChat} />}
      {error && (
        <div role="alert" className="px-2 text-xs text-destructive-foreground">
          {error}
        </div>
      )}
    </>
  );
}

function homeActivity(
  thread: SidebarThreadSummary,
  checkout: HomeJob,
  localLastVisitedAt: string | undefined,
) {
  const activity = resolveSidebarRowActivity(thread, { localLastVisitedAt, wokeAt: null });
  const dot = projectsLayoutDot(activity);
  const limited = activity.status === "limited";
  const home = { dot, limited, checkout: undefined };
  if (!checkout || (dot === "attention" && !limited)) return home;
  const { status } = checkout;
  const current = { dot: null, limited: false, checkout: status };
  if (status === "approval" || status === "waiting") return current;
  // A visit settles a Home failure. Expiry or interruption of a different job cannot settle it.
  if (
    (dot === "failed" || limited) &&
    (status === "expired" ||
      status === "stopped" ||
      status === "interrupted" ||
      status === "dailyActive" ||
      status === "dailyPaused" ||
      status === "briefReady" ||
      status === "briefReading" ||
      status === "dailyReady")
  )
    return home;
  const run = thread.latestRun;
  const updated = run?.completedAt ?? run?.startedAt ?? run?.requestedAt;
  const newerHome = updated && Date.parse(updated) > Date.parse(checkout.updatedAt);
  if (dot === "working" || (newerHome && (dot !== null || !attentionFor(status)))) return home;
  return current;
}

// Read the same cached shells as the expanded rows, without opening any conversations.
function useCollapsedAttention({
  environmentId,
  bots,
  showCheckouts,
}: {
  environmentId: EnvironmentId;
  bots: BotDirectory["bots"] | undefined;
  showCheckouts: Visibility;
}) {
  const homes = useAtomValue(
    Atom.make((get) =>
      bots
        ?.filter((bot) => bot.enabled)
        .map((bot) => {
          const ref = bot.homeThreadId && scopeThreadRef(environmentId, bot.homeThreadId);
          return {
            bot,
            checkout: homeJob(bot, showCheckouts),
            thread: ref && get(environmentThreadShells.quietThreadShellAtom(ref)),
          };
        }),
    ),
  );
  return useUiStateStore(
    (state) =>
      homes?.find(({ bot, thread, checkout }) => {
        if (!thread) return attentionFor(checkout?.status) || homeTeamProgress(bot)?.reviewDraft;
        if (thread.archivedAt != null || thread.deletedAt != null) return false;
        const key = scopedThreadKey(scopeThreadRef(environmentId, thread.id));
        const activity = homeActivity(thread, checkout, state.threadLastVisitedAtById[key]);
        return (
          homeTeamProgress(bot)?.reviewDraft ||
          activity.dot === "attention" ||
          activity.dot === "failed" ||
          attentionFor(checkout?.status)
        );
      })?.bot,
  );
}

function CheckoutStatus({ value }: { value: HomeJobStatus }) {
  const gt = useGT();
  const daily = useDailyCheckLabels();
  const label =
    typeof value === "object"
      ? gt("{count} checks passed", { count: value.passed })
      : {
          ...daily,
          briefReady: gt("Morning brief"),
          briefReview: gt("Morning brief"),
          briefBlocked: gt("Review access"),
          briefReading: gt("Checking…"),
          approval: gt("Waiting for approval"),
          working: gt("Working", { $context: "thread status" }),
          failed: gt("Checkout failed"),
          waiting: gt("Waiting for you"),
          repairFailed: gt("Run failed"),
          repairDone: gt("Run complete"),
          fileFailed: gt("File check failed"),
          filePassed: gt("File check passed"),
          stale: gt("Recheck needed"),
          unavailable: gt("Evidence unavailable"),
          stopped: gt("Stopped"),
          interrupted: gt("Interrupted"),
          expired: gt("Approval expired"),
          reproduced: gt("Reproduced · no edits"),
        }[value];
  const needs = attentionFor(value);
  return (
    <span
      className={cn(
        "flex min-w-0 items-center gap-1 text-xs",
        needs ? "text-warning-foreground" : "text-sidebar-muted-foreground",
      )}
    >
      {needs && (
        <span
          aria-hidden
          className="absolute end-3 top-1/2 size-1.5 -translate-y-1/2 rounded-full bg-warning group-focus-within/bot:hidden group-hover/bot:hidden pointer-coarse:hidden"
        />
      )}
      <span className="truncate">{label}</span>
    </span>
  );
}

type HomeTeam = NonNullable<BotSummary["teamProgress"]>[number];

function showHomeTeam(progress: HomeTeam, checkout: HomeJob, lastTurn?: string | null) {
  if (checkout && attentionFor(checkout.status)) return false;
  if (teamJobActive(progress)) return true;
  const at = Date.parse(progress.createdAt);
  return (
    (!lastTurn || at > Date.parse(lastTurn)) && (!checkout || at > Date.parse(checkout.updatedAt))
  );
}

function HomeTeamStatus({ progress }: { progress: HomeTeam }) {
  const gt = useGT();
  const { count, phase } = progress;
  const text = {
    running: progress.research
      ? gt("Working")
      : gt("{count, plural, one {{count} teammate working} other {{count} teammates working}}", {
          count,
        }),
    reviewing: gt("Checking results"),
    completed: progress.research
      ? gt("Finished")
      : gt("{count, plural, one {{count} teammate finished} other {{count} teammates finished}}", {
          count,
        }),
    partial: gt("Partial results"),
    interrupted: gt("Interrupted"),
    failed: gt("Failed"),
    stopped: gt("Stopped"),
  }[phase];
  return (
    <span className="truncate text-xs text-sidebar-muted-foreground">
      {progress.research && <>{gt("Research")} · </>}
      {progress.reviewDraft ? gt("Review email") : text}
    </span>
  );
}

/** What the bot's Home needs, marked as a Projects layout thread row would mark it. */
function HomeStatus({
  draftLabel,
  environmentId,
  threadId,
  checkout,
  progress,
}: {
  draftLabel: string | null;
  progress: HomeTeam | undefined;
  environmentId: EnvironmentId;
  threadId: ThreadId;
  checkout: HomeJob;
}) {
  const gt = useGT();
  const ref = scopeThreadRef(environmentId, threadId);
  const thread = useQuietThreadShell(ref);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const localLastVisitedAt = useUiStateStore(
    (state) => state.threadLastVisitedAtById[scopedThreadKey(ref)],
  );
  const run = thread?.latestRun;
  const updated = run?.completedAt ?? run?.startedAt ?? run?.requestedAt;
  if (progress && showHomeTeam(progress, checkout, updated)) {
    return <HomeTeamStatus progress={progress} />;
  }
  if (thread === null) return checkout ? <CheckoutStatus value={checkout.status} /> : null;
  const { dot, limited, checkout: status } = homeActivity(thread, checkout, localLastVisitedAt);
  if (status) return <CheckoutStatus value={status} />;
  if (dot === null) {
    const last = thread.latestRun?.status === "completed" && thread.latestRun.completedAt;
    const preview = last
      ? gt("Chat · {time}", { time: formatDayAwareTimestamp(last, timestampFormat) })
      : gt("Continue chatting");
    return (
      <span className="truncate text-xs text-sidebar-muted-foreground">
        {draftLabel ?? preview}
      </span>
    );
  }
  const label =
    dot === "working"
      ? gt("Working", { $context: "thread status" })
      : dot === "failed"
        ? gt("Chat failed")
        : limited
          ? gt("Usage limit reached")
          : dot === "attention"
            ? gt("Needs your attention")
            : gt("Done", { $context: "thread status" });
  return (
    <span
      className={cn(
        "flex items-center gap-1 text-xs",
        dot === "attention" ? "text-warning-foreground" : "text-sidebar-muted-foreground",
      )}
    >
      <ProjectsLayoutStatusDot dot={dot} label={label} />
      <span className="truncate">{label}</span>
    </span>
  );
}
