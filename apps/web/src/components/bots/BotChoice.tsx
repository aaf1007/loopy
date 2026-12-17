import {
  supportsBotConnectors,
  type BotSelection,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon, ChevronDownIcon, PawPrintIcon, PlusIcon } from "lucide-react";
import type { DraftId } from "~/composerDraftStore";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { BotAvatar } from "./BotAvatar";
import { openBotPanel } from "./botPanel";
import { selectDraftBot, useBots } from "./useBots";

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
  environmentId,
  projectId,
  threadId,
  draftId,
  selection,
  driver,
  initialRevision,
  busy,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId | null;
  threadId: ThreadId;
  draftId: DraftId | null;
  selection: BotSelection | undefined;
  driver: string | undefined;
  initialRevision: number | undefined;
  busy: boolean;
}) {
  const gt = useGT();
  const { data, manage, available, error } = useBots(environmentId);
  const bots = data?.bots.filter((item) => item.enabled) ?? [];
  const bot = data?.bots.find((item) => item.id === selection?.id);
  const changed = bot && initialRevision !== undefined && initialRevision < bot.revision;
  const { data: turn } = useEnvironmentQuery(
    manage && changed && !busy
      ? serverEnvironment.botsLastTurn({ environmentId, input: { threadId } })
      : null,
  );
  if (!selection && (!bots.length || !draftId)) return null;
  const target = { environmentId, ...(projectId && { projectId }), ...(!draftId && { threadId }) };
  const canSelect = draftId && !selection?.home;
  const warning =
    !available || error || (selection && data && !bot)
      ? gt("Bot unavailable")
      : bot && !bot.enabled
        ? gt("This bot is disabled.")
        : bot?.needsReview
          ? gt("Review connector access")
          : bot?.toolCount && !supportsBotConnectors(driver)
            ? gt("Choose Codex or Claude Code to use this bot’s tools.")
            : null;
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
              <MenuItem onClick={() => selectDraftBot(draftId, null)}>
                {gt("No bot")}
                {!selection && <CheckIcon className="ms-auto" />}
              </MenuItem>
              {bots.map((item) => (
                <MenuItem key={item.id} onClick={() => selectDraftBot(draftId, item)}>
                  <BotAvatar avatar={item.avatar} size={19} />
                  <span className="truncate">{item.name}</span>
                  {item.id === selection?.id && <CheckIcon className="ms-auto" />}
                </MenuItem>
              ))}
              {manage && (
                <MenuItem onClick={() => openBotPanel({ ...target, draftId })}>
                  <PlusIcon />
                  {gt("New bot")}
                </MenuItem>
              )}
            </>
          )}
          {bot && manage && (
            <>
              {canSelect && <MenuSeparator />}
              <MenuItem onClick={() => openBotPanel({ ...target, botId: bot.id })}>
                {gt("Edit bot")}
              </MenuItem>
              <MenuItem onClick={() => openBotPanel({ ...target, botId: bot.id, tab: "memory" })}>
                {gt("Memory", { $context: "saved bot notes" })}
              </MenuItem>
              <MenuItem
                onClick={() => openBotPanel({ ...target, botId: bot.id, tab: "connectors" })}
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
          onClick={() => openBotPanel({ ...target, botId: bot.id, tab: "memory" })}
        >
          {bot.pending
            ? gt("Review memory ({count})", { count: bot.pending })
            : gt("Memory", { $context: "saved bot notes" })}
        </Button>
      )}
    </div>
  );
}
