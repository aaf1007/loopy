import { chatIdentity } from "@t3tools/client-runtime/bot-jobs";
import {
  supportsBotConnectors,
  type BotSummary,
  type BotSelection,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import { useCanRepair } from "./useProjectRepairs";
import { useCanWatch } from "./useProjectWatch";
import { requestFix, requestRepair, requestWatch } from "./usePrivateFix";
import { useGT, useMessages } from "gt-react";
import { CheckIcon, ChevronDownIcon, CodeXmlIcon, PlusIcon } from "lucide-react";
import type { DraftId } from "~/composerDraftStore";
import { cn } from "~/lib/utils";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentScope } from "~/state/session";
import { AuthOrchestrationReadScope } from "@t3tools/contracts";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { BotAvatar } from "./BotAvatar";
import { openBotPanel, openBrief } from "./botPanel";
import { botChoiceIssue, type BotTarget } from "./botAvailability";
import { selectDraftBot, useBots } from "./useBots";

export function BotHomeHeading({
  environmentId,
  id,
  project,
}: {
  environmentId: EnvironmentId;
  id: string;
  project?: string;
}) {
  const gt = useGT();
  const { data } = useBots(environmentId);
  const bot = chatIdentity(data, id);
  return (
    <div className="mx-auto flex max-w-full flex-col items-center gap-2">
      {bot && (
        <div className="inline-flex [@media(max-height:34rem)]:hidden">
          <BotAvatar avatar={bot} size={52} />
        </div>
      )}
      <h1 className="max-w-full truncate text-center text-lg font-semibold tracking-tight">
        {bot?.name ?? gt("Home")}
      </h1>
      <p className="text-xs text-muted-foreground">{project ?? gt("Home · No project")}</p>
      {bot && !project && (
        <p className="max-w-sm text-center text-xs text-muted-foreground">
          {gt("Your ongoing chat with {name}. Project work stays in its own thread.", {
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
  showStarters,
  namedInHeader = false,
  offerFix = false,
  inComposer = false,
  privateWorktree = false,
}: {
  target: BotTarget;
  threadId: ThreadId;
  draftId: DraftId | null;
  selection: BotSelection | undefined;
  initialRevision: number | undefined;
  busy: boolean;
  showStarters: boolean;
  namedInHeader?: boolean;
  offerFix?: boolean;
  inComposer?: boolean;
  privateWorktree?: boolean;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const { environmentId, projectId } = target;
  const { data, host, manage, issue } = useBots(environmentId);
  const canWatch = useCanWatch(environmentId);
  const canRepair = useCanRepair(environmentId);
  const brief = useEnvironment(environmentId)?.serverConfig?.environment.capabilities.botBrief;
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const bots =
    data?.bots.filter(
      (item) => item.enabled && item.kind !== "bot" && (item.kind !== "coding" || projectId),
    ) ?? [];
  const bot = chatIdentity(data, selection?.id);
  const workRevision = bot?.workRevision ?? bot?.revision;
  const changed =
    workRevision !== undefined && initialRevision !== undefined && initialRevision < workRevision;
  const { data: turn } = useEnvironmentQuery(
    manage && changed && !busy
      ? serverEnvironment.botsLastTurn({ environmentId, input: { threadId } })
      : null,
  );
  const fix =
    offerFix && !selection?.leadId ? (
      <Button
        size={selection?.home ? "sm-pill" : "xs"}
        variant="outline"
        onClick={() => requestFix({ environmentId, threadId })}
      >
        {gt("Checkout demo")}
      </Button>
    ) : null;
  const fixOnly = !selection && (!bots.length || !draftId);
  if (fixOnly && !fix) return null;
  const panel = {
    environmentId,
    ...(selection?.leadId && { memberOf: selection.leadId }),
    ...(projectId && { projectId }),
    ...(!draftId && { threadId }),
  };
  const canSelect = draftId && !selection?.home && !selection?.leadId;
  const hasHomeHeader = (selection?.home || (namedInHeader && !canSelect)) && bot;
  const warning = issue
    ? resolve(issue)
    : selection && data && !bot
      ? gt("Bot no longer available")
      : bot && !bot.enabled
        ? gt("This bot is disabled.")
        : selection?.connectorAccess === "none"
          ? null
          : bot?.needsReview
            ? gt("Review connector access")
            : bot?.toolCount && !supportsBotConnectors(target.provider?.driverKind)
              ? gt("Choose Codex or Claude Code to use this bot’s tools.")
              : null;
  const choices = { target, selected: selection?.id };
  const allBots =
    canSelect &&
    bots.map((item) => (
      <BotItem key={item.id} bot={item} host={host} draftId={draftId} {...choices} />
    ));
  return (
    <div
      className={cn(
        "flex min-w-0 flex-wrap items-center gap-1 text-xs text-muted-foreground empty:hidden",
        inComposer
          ? "px-3 pt-2"
          : "py-1 before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-5 before:bg-linear-to-t before:from-background before:to-transparent",
        (hasHomeHeader || (namedInHeader && bot)) &&
          (!showStarters || namedInHeader) &&
          !warning &&
          !bot.pending &&
          !turn &&
          "group-has-data-home-composer/composer-stack:hidden",
      )}
      data-bot-controls
      data-testid="bot-choice"
    >
      {(!hasHomeHeader || warning) && !fixOnly && (
        <Menu>
          <MenuTrigger
            render={
              <Button
                size="xs"
                variant={inComposer && canSelect ? "outline" : inComposer ? "ghost" : "ghost-muted"}
                className="min-w-0 shrink"
                disabled={!canSelect && (!bot || !manage)}
                aria-label={canSelect ? gt("Choose bot") : gt("Bot settings")}
              />
            }
          >
            {bot ? <BotAvatar avatar={bot} size={18} /> : <CodeXmlIcon />}
            <span className="ms-0.5 truncate">
              {bot?.name ?? (selection ? gt("Bot") : gt("No bot"))}
            </span>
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
                {allBots}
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
                {!selection?.leadId && (
                  <MenuItem
                    onClick={() => openBotPanel({ ...panel, botId: bot.id, tab: "connectors" })}
                  >
                    {gt("Connectors")}
                  </MenuItem>
                )}
              </>
            )}
          </MenuPopup>
        </Menu>
      )}
      {inComposer &&
        !warning &&
        !fixOnly &&
        (privateWorktree ? (
          <span>· {gt("Private worktree")}</span>
        ) : !selection && canSelect ? (
          <span>· {gt("Optional bot")}</span>
        ) : null)}
      {selection?.home && !selection.leadId && bot?.enabled && canRead && brief && (
        <Button
          size="sm-pill"
          variant="outline"
          onClick={() => {
            requestFix(null);
            openBrief({ environmentId, botId: bot.id });
          }}
        >
          {gt("Brief me")}
        </Button>
      )}
      {selection?.home && !selection.leadId && bot?.enabled && canRead && canRepair && (
        <Button
          size="sm-pill"
          variant="outline"
          onClick={() => requestRepair({ environmentId, threadId })}
        >
          {gt("Fix a project")}
        </Button>
      )}
      {selection?.home && !selection.leadId && bot?.enabled && canRead && canWatch && (
        <Button
          size="sm-pill"
          variant="outline"
          onClick={() => requestWatch({ environmentId, threadId })}
        >
          {gt("Daily check")}
        </Button>
      )}
      {fix}
      {warning && (
        <span role="status" className="text-warning-foreground">
          {warning}
        </span>
      )}
      {!warning && bot && bot.toolCount > 0 && selection?.connectorAccess === "none" && (
        <span>{gt("Connected apps are off for this task.")}</span>
      )}
      {!warning && changed && bot && turn?.id === bot.id && turn.revision < workRevision && (
        <span role="status">{gt("Updated for the next turn")}</span>
      )}
      {bot && manage && ((!hasHomeHeader && !inComposer) || bot.pending > 0) && (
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

function BotItem({
  target,
  draftId,
  selected,
  bot,
  host,
}: ChoicesProps & {
  bot: BotSummary;
  host: string;
}) {
  const resolve = useMessages();
  const issue = botChoiceIssue(bot, target, bot.kind === "coding" ? "none" : "profile");
  return (
    <MenuItem
      disabled={!!issue}
      onClick={() => {
        if (!issue) selectDraftBot(draftId, bot, target.environmentId);
      }}
    >
      <BotAvatar avatar={bot} size={19} />
      <span className="min-w-0">
        <span className="block truncate">{bot.name}</span>
        <span className="block text-xs text-muted-foreground">
          {host}
          {issue && <> · {resolve(issue)}</>}
        </span>
      </span>
      {bot.id === selected && <CheckIcon className="ms-auto" />}
    </MenuItem>
  );
}
