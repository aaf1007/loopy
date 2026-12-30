import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type BotSummary,
} from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { deriveProviderInstanceEntries } from "~/providerInstances";
import { botChoiceIssue, botHostIssue, type BotTarget } from "./botAvailability";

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
  environmentId: EnvironmentId.make("remote"),
  projectId: null,
  projectAvailable: true,
  providers,
  provider: providers[0],
};

it("blocks bots when the draft project is unavailable", () => {
  expect(botChoiceIssue(bot, { ...target, projectAvailable: false })).toBeTruthy();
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
  expect(botChoiceIssue(bot, cursor)).toBeTruthy();
  expect(botChoiceIssue({ ...bot, toolCount: 0 }, cursor)).toBeNull();
  expect(botChoiceIssue({ ...bot, kind: "coding", needsReview: true }, cursor, "none")).toBeNull();
  const saved = {
    ...bot,
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" },
  };
  expect(botChoiceIssue(saved, cursor)).toBeNull();
  expect(botChoiceIssue(saved, { ...target, providers: [] })).toBeTruthy();
  const disabled = providers.map((entry) => ({ ...entry, enabled: false }));
  expect(botChoiceIssue(saved, { ...target, providers: disabled })).toBeTruthy();
  expect(botChoiceIssue({ ...bot, enabled: false }, target)).toBeTruthy();
  expect(botChoiceIssue({ ...bot, needsReview: true }, target)).toBeTruthy();
});
