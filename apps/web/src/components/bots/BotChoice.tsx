import {
  buildProjectGroups,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import {
  createProjectScopeResolver,
  type ResolvedProjectScope,
} from "@t3tools/client-runtime/state/project-profiles";
import {
  supportsBotConnectors,
  type BotSummary,
  type BotSelection,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { CheckIcon, ChevronDownIcon, PawPrintIcon, PlusIcon } from "lucide-react";
import type { DraftId } from "~/composerDraftStore";
import { useClientSettings } from "~/hooks/useSettings";
import { useProjects } from "~/state/entities";
import { useConnectedEnvironmentIds } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { Button } from "../ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { BotAvatar } from "./BotAvatar";
import { openBotPanel } from "./botPanel";
import { botChoiceIssue, botKey, type BotRef, type BotTarget } from "./botTeams";
import { useActiveBotTeam } from "./useBotTeam";
import { selectDraftBot, useBotMember, useBots } from "./useBots";

export function BotHomeHeading({
  environmentId,
  id,
}: {
  environmentId: EnvironmentId;
  id: string;
}) {
  const gt = useGT();
  const { data } = useBots(environmentId);
  const bot = data?.bots.find((item) => item.id === id);
  return (
    <div className="mx-auto flex max-w-full flex-col items-center gap-2">
      {bot && (
        <div className="inline-flex [@media(max-height:34rem)]:hidden">
          <BotAvatar avatar={bot.avatar} size={68} />
        </div>
      )}
      <h1 className="max-w-full truncate text-center text-2xl tracking-tight sm:text-3xl">
        {bot?.name ?? gt("Home")}
      </h1>
      <p className="text-sm text-muted-foreground">{gt("Home · No project")}</p>
      {bot && (
        <p className="max-w-sm text-center text-xs text-muted-foreground">
          {gt("Your ongoing chat with {name}. Work it starts in a project shows under Projects.", {
            name: bot.name,
          })}
        </p>
      )}
    </div>
  );
}

export function BotChoice({
  target,
  threadId,
  draftId,
  selection,
  initialRevision,
  busy,
}: {
  target: BotTarget;
  threadId: ThreadId;
  draftId: DraftId | null;
  selection: BotSelection | undefined;
  initialRevision: number | undefined;
  busy: boolean;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const { environmentId, projectId } = target;
  const { data, host, manage, issue } = useBots(environmentId);
  const team = useActiveBotTeam();
  const bots = data?.bots.filter((item) => item.enabled) ?? [];
  const bot = data?.bots.find((item) => item.id === selection?.id);
  const changed = bot && initialRevision !== undefined && initialRevision < bot.revision;
  const { data: turn } = useEnvironmentQuery(
    manage && changed && !busy
      ? serverEnvironment.botsLastTurn({ environmentId, input: { threadId } })
      : null,
  );
  if (!selection && ((!bots.length && !team) || !draftId)) return null;
  const panel = { environmentId, ...(projectId && { projectId }), ...(!draftId && { threadId }) };
  const canSelect = draftId && !selection?.home;
  const warning = issue
    ? resolve(issue)
    : selection && data && !bot
      ? gt("Bot no longer available")
      : bot && !bot.enabled
        ? gt("This bot is disabled.")
        : bot?.needsReview
          ? gt("Review connector access")
          : bot?.toolCount && !supportsBotConnectors(target.provider?.driverKind)
            ? gt("Choose Codex or Claude Code to use this bot’s tools.")
            : null;
  const choices = { target, selected: selection?.id };
  const allBots =
    canSelect &&
    bots.map((item) => (
      <BotItem
        key={item.id}
        bot={item}
        owner={environmentId}
        host={host}
        draftId={draftId}
        {...choices}
        scope={null}
      />
    ));
  return (
    <div
      className="flex min-w-0 flex-wrap items-center gap-1 pb-1 text-xs text-muted-foreground"
      data-testid="bot-choice"
    >
      <Menu>
        <MenuTrigger
          render={
            <Button
              size="xs"
              variant="ghost-muted"
              className="min-w-0 shrink"
              disabled={!canSelect && (!bot || !manage)}
              aria-label={canSelect ? gt("Choose bot") : gt("Bot settings")}
            />
          }
        >
          {bot ? <BotAvatar avatar={bot.avatar} size={18} /> : <PawPrintIcon />}
          <span className="truncate">{bot?.name ?? gt("Bot")}</span>
          {selection?.home && gt("Home")}
          <ChevronDownIcon />
        </MenuTrigger>
        <MenuPopup side="top" align="start" className="max-w-[min(22rem,85vw)]">
          {canSelect && (
            <>
              <MenuItem onClick={() => selectDraftBot(draftId, null, environmentId)}>
                {gt("No bot")}
                {!selection && <CheckIcon className="ms-auto" />}
              </MenuItem>
              {team ? (
                <>
                  <TeamChoices team={team} draftId={draftId} {...choices} />
                  <MenuSeparator />
                  <MenuSub>
                    <MenuSubTrigger disabled={!bots.length}>{gt("All bots")}</MenuSubTrigger>
                    <MenuSubPopup className="max-w-[min(22rem,85vw)]">{allBots}</MenuSubPopup>
                  </MenuSub>
                </>
              ) : (
                allBots
              )}
              {manage && (
                <MenuItem onClick={() => openBotPanel({ ...panel, draftId })}>
                  <PlusIcon />
                  {gt("New bot")}
                </MenuItem>
              )}
            </>
          )}
          {bot && manage && (
            <>
              {canSelect && <MenuSeparator />}
              <MenuItem onClick={() => openBotPanel({ ...panel, botId: bot.id })}>
                {gt("Edit bot")}
              </MenuItem>
              <MenuItem onClick={() => openBotPanel({ ...panel, botId: bot.id, tab: "memory" })}>
                {gt("Memory", { $context: "saved bot notes" })}
              </MenuItem>
              <MenuItem
                onClick={() => openBotPanel({ ...panel, botId: bot.id, tab: "connectors" })}
              >
                {gt("Connectors")}
              </MenuItem>
            </>
          )}
        </MenuPopup>
      </Menu>
      {warning && (
        <span role="status" className="text-warning-foreground">
          {warning}
        </span>
      )}
      {!warning && bot && turn?.id === bot.id && turn.revision < bot.revision && (
        <span role="status">{gt("Updated for the next turn")}</span>
      )}
      {bot && manage && (
        <Button
          size="xs"
          variant="ghost-muted"
          onClick={() => openBotPanel({ ...panel, botId: bot.id, tab: "memory" })}
        >
          {bot.pending
            ? gt("Review memory ({count})", { count: bot.pending })
            : gt("Memory", { $context: "saved bot notes" })}
        </Button>
      )}
    </div>
  );
}

type ChoicesProps = {
  target: BotTarget;
  draftId: DraftId;
  selected: string | undefined;
};

function TeamChoices({
  team,
  ...choices
}: ChoicesProps & {
  team: NonNullable<ReturnType<typeof useActiveBotTeam>>;
}) {
  const projects = useProjects();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const settings = useClientSettings(selectProjectGroupingSettings);
  const groups = buildProjectGroups({
    projects,
    settings,
    groupScratchProjects: true,
    preferredEnvironmentId: null,
  });
  const resolveScope = createProjectScopeResolver({ groups, projects, connectedEnvironmentIds });
  const scope = resolveScope({ kind: "profile", profile: team.profile });
  return (
    <MenuGroup>
      <MenuGroupLabel>{team.profile.name}</MenuGroupLabel>
      {team.members.map((member) => (
        <TeamItem key={botKey(member)} member={member} {...choices} scope={scope} />
      ))}
    </MenuGroup>
  );
}

function TeamItem({
  member,
  ...choices
}: ChoicesProps & { member: BotRef; scope: ResolvedProjectScope }) {
  const resolve = useMessages();
  const { bot, host, issue } = useBotMember(member);
  if (!bot)
    return (
      <MenuItem disabled>
        {host} · {issue && resolve(issue)}
      </MenuItem>
    );
  return <BotItem {...choices} bot={bot} owner={member.environmentId} host={host} />;
}

function BotItem({
  target,
  draftId,
  selected,
  bot,
  host,
  owner,
  scope,
}: ChoicesProps & {
  bot: BotSummary;
  host: string;
  owner: EnvironmentId;
  scope: ResolvedProjectScope | null;
}) {
  const resolve = useMessages();
  const issue = botChoiceIssue(bot, owner, target, scope);
  return (
    <MenuItem
      disabled={!!issue}
      onClick={() => {
        if (!issue) selectDraftBot(draftId, bot, owner);
      }}
    >
      <BotAvatar avatar={bot.avatar} size={19} />
      <span className="min-w-0">
        <span className="block truncate">{bot.name}</span>
        <span className="block text-xs text-muted-foreground">
          {host}
          {issue && <> · {resolve(issue)}</>}
        </span>
      </span>
      {owner === target.environmentId && bot.id === selected && <CheckIcon className="ms-auto" />}
    </MenuItem>
  );
}
