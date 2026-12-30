import type { BotSummary, ModelSelection, ThreadLeadWrite } from "@t3tools/contracts";
import { botChoiceIssue, type BotTarget, workerModelName } from "../bots/botAvailability";

type Approval = Extract<ThreadLeadWrite["change"], { type: "approveWorkers" }>;
export type WorkerDraft = { task: string; botId: string };

export function workerChoices(
  target: BotTarget,
  selection: ModelSelection,
  bots: readonly BotSummary[],
) {
  const available = target.providers.filter(
    (entry) =>
      entry.enabled &&
      entry.installed &&
      entry.isAvailable &&
      entry.status !== "error" &&
      entry.status !== "disabled" &&
      entry.snapshot.auth.status !== "unauthenticated" &&
      entry.snapshot.supportedRuntimeModes?.includes("approval-required") !== false,
  );
  return [null, ...bots].flatMap((bot) => {
    if (bot && (bot.kind === "bot" || botChoiceIssue(bot, target))) return [];
    const { instanceId, model } = bot?.modelSelection ?? selection;
    const provider = available.find((entry) => entry.instanceId === instanceId);
    if (!provider) return [];
    return [
      {
        id: bot?.id ?? "",
        name: bot?.name,
        tools: bot?.toolCount ?? 0,
        provider: provider.displayName,
        modelName: workerModelName(provider.models, model),
        assignment: { instanceId, model, bot: bot ? { id: bot.id, revision: bot.revision } : null },
      },
    ];
  });
}

export function workerTasks(
  drafts: readonly WorkerDraft[],
  choices: ReturnType<typeof workerChoices>,
) {
  const tasks: Array<Approval["tasks"][number]> = [];
  for (const draft of drafts) {
    const choice = choices.find((item) => item.id === draft.botId);
    const task = draft.task.trim();
    if (!choice || !task || tasks.some((other) => other.task === task)) return null;
    tasks.push({ task, ...choice.assignment });
  }
  return tasks;
}

export function sameReview(review: Approval, current: ReturnType<typeof workerTasks>) {
  return (
    current?.length === review.tasks.length &&
    current.every((task, index) => {
      const before = review.tasks[index]!;
      return (
        task.task === before.task &&
        task.instanceId === before.instanceId &&
        task.model === before.model &&
        task.bot?.id === before.bot?.id &&
        task.bot?.revision === before.bot?.revision
      );
    })
  );
}
