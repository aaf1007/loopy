import {
  type EnvironmentId,
  supportsBotConnectors,
  type BotSummary,
  type ProjectId,
  type ServerProviderModel,
} from "@t3tools/contracts";
import { msg } from "gt-react";
import type { ProviderInstanceEntry } from "~/providerInstances";

export function workerModelName(models: readonly ServerProviderModel[] | undefined, model: string) {
  return models?.find(({ slug }) => slug === model)?.name ?? model;
}

export function botHostIssue(input: { connected: boolean; capable: boolean; operate: boolean }) {
  if (!input.connected) return msg("Offline");
  if (!input.capable) return msg("This host doesn’t support bots.");
  if (!input.operate) return msg("You don’t have permission to use bots on this host.");
  return null;
}

function botIssue(bot: BotSummary, isolated: boolean) {
  if (!bot.enabled) return msg("This bot is disabled.");
  if (!isolated && bot.needsReview) return msg("Review connector access");
  return null;
}

export function botProviderReady(
  provider: ProviderInstanceEntry | undefined,
): provider is ProviderInstanceEntry {
  return (
    !!provider?.enabled &&
    provider.isAvailable &&
    provider.installed &&
    provider.status !== "error" &&
    provider.snapshot.auth.status !== "unauthenticated"
  );
}

export interface BotTarget {
  environmentId: EnvironmentId;
  projectId: ProjectId | null;
  projectAvailable: boolean;
  providers: readonly ProviderInstanceEntry[];
  provider: ProviderInstanceEntry | undefined;
}

/** A saved model replaces the draft provider when selected. Check that exact instance. */
export function botChoiceIssue(
  bot: BotSummary,
  target: BotTarget,
  access: "profile" | "none" = "profile",
) {
  const isolated = access === "none";
  if (!target.projectAvailable) return msg("Project unavailable");
  const issue = botIssue(bot, isolated);
  if (issue) return issue;
  const provider = bot.modelSelection
    ? target.providers.find((entry) => entry.instanceId === bot.modelSelection?.instanceId)
    : target.provider;
  if (!botProviderReady(provider)) return msg("Provider unavailable for this project");
  if (!isolated && bot.toolCount && !supportsBotConnectors(provider.driverKind))
    return msg("Choose Codex or Claude Code to use this bot’s tools.");
  return null;
}
