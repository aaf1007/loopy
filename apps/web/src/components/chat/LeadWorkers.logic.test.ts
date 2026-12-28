import {
  EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type BotSummary,
} from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { deriveProviderInstanceEntries } from "~/providerInstances";
import { sameReview, workerChoices, workerTasks } from "./LeadWorkers.logic";

const providers = deriveProviderInstanceEntries(
  ["codex", "claudeAgent"].map((driver) => ({
    driver: ProviderDriverKind.make(driver),
    instanceId: ProviderInstanceId.make(driver),
    enabled: true,
    installed: true,
    status: "ready",
    version: null,
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [{ slug: "profile-model", name: "Coding model", isCustom: false, capabilities: null }],
    slashCommands: [],
    skills: [],
  })),
);
const target = {
  environmentId: EnvironmentId.make("host"),
  projectId: ProjectId.make("project"),
  projectAvailable: true,
  providers,
  provider: providers[0],
};
const owner = { instanceId: providers[0]!.instanceId, model: "owner-model" };
const bot: BotSummary = {
  id: "5f6b8ea5-182d-4561-909a-ee4ba2500eac",
  revision: 1,
  name: "Scout",
  avatar: "Scout",
  enabled: true,
  modelSelection: { instanceId: providers[1]!.instanceId, model: "profile-model" },
  toolCount: 2,
  needsReview: false,
  homeThreadId: null,
  pending: 0,
};
const drafts = [
  { task: "Inspect", botId: bot.id },
  { task: " Test ", botId: "" },
];

it("reviews the exact project bot and unbound model without granting access to stale choices", () => {
  const choices = workerChoices(target, owner, [bot]);
  expect(choices.map((choice) => choice.modelName)).toEqual(["owner-model", "Coding model"]);
  const tasks = workerTasks(drafts, choices)!;
  expect(tasks).toEqual([
    { task: "Inspect", bot: { id: bot.id, revision: 1 }, ...bot.modelSelection },
    { task: "Test", bot: null, ...owner },
  ]);
  const review = { type: "approveWorkers" as const, requestId: "once", tasks };
  expect(sameReview(review, tasks)).toBe(true);
  for (const changed of [
    workerChoices(target, owner, [{ ...bot, revision: 2 }]),
    workerChoices(target, { ...owner, model: "another" }, [bot]),
    workerChoices(target, owner, [{ ...bot, enabled: false }]),
    workerChoices(target, owner, [{ ...bot, needsReview: true }]),
    workerChoices({ ...target, providers: providers.slice(0, 1) }, owner, [bot]),
  ])
    expect(sameReview(review, workerTasks(drafts, changed))).toBe(false);
  expect(workerTasks([...drafts, { botId: "", task: "Test" }], choices)).toBeNull();
  expect(workerTasks([...drafts, { botId: "", task: " " }], choices)).toBeNull();
  expect(workerTasks([...drafts, { botId: "", task: "Document" }], choices)).toHaveLength(3);
});
