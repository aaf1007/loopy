import { buildProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import { projectProfileFixtures } from "@t3tools/client-runtime/state/project-profile-fixtures";
import { createProjectScopeResolver } from "@t3tools/client-runtime/state/project-profiles";
import { ProviderDriverKind, ProviderInstanceId, type BotSummary } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { deriveProviderInstanceEntries } from "~/providerInstances";
import { botChoiceIssue, botHostIssue, editBotTeam, type BotTarget } from "./botTeams";

const { local, remote, settings, projects, app, website, home, work } = projectProfileFixtures();
const bot: BotSummary = {
  id: "6f9f3b8e-2d4c-4b7a-9e1f-0c5d2a7b8e41",
  name: "Scout",
  avatar: "Scout",
  enabled: true,
  modelSelection: null,
  toolCount: 1,
  needsReview: false,
  revision: 1,
  homeThreadId: null,
  pending: 0,
};
const localScout = { environmentId: local, botId: bot.id };
const remoteScout = { environmentId: remote, botId: bot.id };
const providers = deriveProviderInstanceEntries(
  ["codex", "cursor"].map((driver) => ({
    driver: ProviderDriverKind.make(driver),
    instanceId: ProviderInstanceId.make(driver),
    enabled: true,
    installed: true,
    status: "ready",
    version: null,
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
  })),
);
const target: BotTarget = {
  environmentId: remote,
  projectId: website.id,
  projectAvailable: true,
  providers,
  provider: providers[0],
};

it("shares references without merging matching bot IDs across hosts or copying bot data", () => {
  const shared = [remoteScout];
  const candidate = { ...localScout, notes: ["private"], grants: ["tool"] };
  const added = editBotTeam(shared, { type: "add", member: candidate });
  expect(added).toEqual([remoteScout, localScout]);
  expect(editBotTeam(added, { type: "add", member: localScout })).toBe(added);
  const reordered = editBotTeam(added, { type: "move", member: localScout, offset: -1 });
  expect(reordered).toEqual([localScout, remoteScout]);
  expect(editBotTeam(reordered, { type: "remove", member: remoteScout })).toEqual([localScout]);
  expect(shared).toEqual([remoteScout]);
});

it("checks overlap, missing projects, host identity and connection against the Wave 1 resolver", () => {
  const groups = buildProjectGroups({ projects, settings });
  const resolve = (connectedEnvironmentIds: (typeof local)[]) =>
    createProjectScopeResolver({ projects, groups, connectedEnvironmentIds });
  const online = resolve([local, remote]);
  for (const profile of [work, home]) {
    const scope = online({ kind: "profile", profile });
    expect(botChoiceIssue(bot, remote, target, scope)).toBeNull();
    expect(botChoiceIssue(bot, local, target, scope)).toBeTruthy();
    expect(botChoiceIssue(bot, remote, { ...target, projectAvailable: false }, scope)).toBeTruthy();
    const offline = resolve([local])({ kind: "profile", profile });
    expect(botChoiceIssue(bot, remote, target, offline)).toBeTruthy();
  }
  const personal = online({ kind: "profile", profile: home });
  const outside = { ...target, projectId: app.id };
  expect(botChoiceIssue(bot, remote, outside, personal)).toBeTruthy();
  expect(botChoiceIssue(bot, remote, outside, null)).toBeNull();
});

it("requires a connected, capable host with current permission even after reconnect", () => {
  const host = { connected: true, capable: true, operate: true };
  expect(botHostIssue(host)).toBeNull();
  expect(botHostIssue({ ...host, connected: false })).toBeTruthy();
  expect(botHostIssue({ ...host, operate: false })).toBeTruthy();
  expect(botHostIssue({ ...host, capable: false })).toBeTruthy();
  expect(botHostIssue(host)).toBeNull();
});

it("checks tools against the effective provider and rejects missing or project-disabled overrides", () => {
  const cursor = { ...target, provider: providers[1] };
  expect(botChoiceIssue(bot, remote, cursor, null)).toBeTruthy();
  expect(botChoiceIssue({ ...bot, toolCount: 0 }, remote, cursor, null)).toBeNull();
  const saved = {
    ...bot,
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" },
  };
  expect(botChoiceIssue(saved, remote, cursor, null)).toBeNull();
  expect(botChoiceIssue(saved, remote, { ...target, providers: [] }, null)).toBeTruthy();
  const disabled = providers.map((entry) => ({ ...entry, enabled: false }));
  expect(botChoiceIssue(saved, remote, { ...target, providers: disabled }, null)).toBeTruthy();
  expect(botChoiceIssue({ ...bot, enabled: false }, remote, target, null)).toBeTruthy();
  expect(botChoiceIssue({ ...bot, needsReview: true }, remote, target, null)).toBeTruthy();
});
