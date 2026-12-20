import { scopedProjectKey, scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { ResolvedProjectScope } from "@t3tools/client-runtime/state/project-profiles";
import { botHomeKey } from "@t3tools/client-runtime/state/threads";
import {
  BotSelection,
  EnvironmentId,
  supportsBotConnectors,
  type BotSummary,
  type ProjectId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { msg } from "gt-react";
import type { ProviderInstanceEntry } from "~/providerInstances";

export const BotTeam = Schema.Array(
  Schema.Struct({ environmentId: EnvironmentId, botId: BotSelection.fields.id }),
);
export type BotTeam = typeof BotTeam.Type;
export type BotRef = BotTeam[number];

export const botKey = (ref: BotRef) => botHomeKey(ref.environmentId, ref.botId);

export type BotTeamEdit =
  | { type: "add"; member: BotRef }
  | { type: "remove"; member: BotRef }
  | { type: "move"; member: BotRef; offset: -1 | 1 };

export function editBotTeam(team: BotTeam, edit: BotTeamEdit): BotTeam {
  const key = botKey(edit.member);
  const index = team.findIndex((entry) => botKey(entry) === key);
  if (edit.type === "add") {
    if (index >= 0) return team;
    const { environmentId, botId } = edit.member;
    return [...team, { environmentId, botId }];
  }
  if (index < 0) return team;
  if (edit.type === "remove") return team.filter((entry) => botKey(entry) !== key);
  const to = index + edit.offset;
  if (to < 0 || to >= team.length) return team;
  const next = [...team];
  next.splice(to, 0, ...next.splice(index, 1));
  return next;
}

export function botHostIssue(input: { connected: boolean; capable: boolean; operate: boolean }) {
  if (!input.connected) return msg("Offline");
  if (!input.capable) return msg("This host doesn’t support bots.");
  if (!input.operate) return msg("You don’t have permission to use bots on this host.");
  return null;
}

export function botIssue(bot: BotSummary) {
  if (!bot.enabled) return msg("This bot is disabled.");
  if (bot.needsReview) return msg("Review connector access");
  return null;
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
  owner: EnvironmentId,
  target: BotTarget,
  scope: ResolvedProjectScope | null,
) {
  if (owner !== target.environmentId) return msg("On a different host");
  if (!target.projectAvailable) return msg("Project unavailable");
  if (
    target.projectId !== null &&
    scope?.kind === "profile" &&
    !scope.scopedProjectKeys.has(scopedProjectKey(scopeProjectRef(owner, target.projectId)))
  )
    return msg("This project is outside the profile.");
  const issue = botIssue(bot);
  if (issue) return issue;
  const provider = bot.modelSelection
    ? target.providers.find((entry) => entry.instanceId === bot.modelSelection?.instanceId)
    : target.provider;
  if (
    !provider?.enabled ||
    !provider.isAvailable ||
    !provider.installed ||
    provider.status === "error" ||
    provider.snapshot.auth.status === "unauthenticated"
  )
    return msg("Provider unavailable for this project");
  if (bot.toolCount && !supportsBotConnectors(provider.driverKind))
    return msg("Choose Codex or Claude Code to use this bot’s tools.");
  return null;
}
