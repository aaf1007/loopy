import type {
  ModelSelection,
  OrchestrationV2AppThread,
  OrchestrationV2ConversationMessage,
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
  RunId,
} from "@t3tools/contracts";
import { latestNativeContextUsage } from "@t3tools/provider-core/server/handoffBudget";
import { latestExecutedRun } from "@t3tools/shared/orchestrationV2ThreadError";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { handoffItemId, sessionBrief } from "../bots/SessionBrief.ts";
import { needsFreshSession } from "../bots/SessionBudget.ts";
import type { ProjectionStoreV2Shape } from "./ProjectionStore.ts";
import type { ProviderSessionManagerV2Shape } from "./ProviderSessionManager.ts";
import { contextBoundaryOrdinal, isScheduledFreshRun } from "./contextBoundary.ts";

export function codingLead(thread: OrchestrationV2AppThread) {
  const { bot } = thread;
  return bot &&
    !bot.home &&
    bot.projectId === thread.projectId &&
    !bot.leadId &&
    !thread.botAssignment &&
    !thread.lineage.sideChat &&
    !thread.delegatedFrom &&
    !thread.workflowRun &&
    !thread.archivedAt &&
    !thread.deletedAt
    ? bot.id
    : undefined;
}

type Notice = Extract<OrchestrationV2TurnItem, { type: "system_notice" }>;
type Trigger =
  | { kind: "manual"; sourceRunId: RunId; text?: string }
  | { kind: "completed"; sourceRunId: RunId }
  | {
      kind: "next";
      modelSelection: ModelSelection;
      message: Pick<OrchestrationV2ConversationMessage, "text" | "attachments">;
    };

export const planCodingSession = Effect.fn("Orchestrator.planCodingSession")(function* (
  store: ProjectionStoreV2Shape,
  sessions: Pick<ProviderSessionManagerV2Shape, "get">,
  projection: OrchestrationV2ThreadProjection,
  trigger: Trigger,
) {
  const { thread, runs } = projection;
  const leadId = codingLead(thread);
  if (
    !leadId ||
    projection.runtimeRequests.some((request) => request.status === "pending") ||
    projection.contextTransfers.some((transfer) => transfer.status === "pending")
  )
    return;
  const source = latestExecutedRun(runs);
  if (
    !source?.startedAt ||
    source.status !== "completed" ||
    (trigger.kind !== "next" && source.id !== trigger.sourceRunId) ||
    isScheduledFreshRun(source, projection.turnItems)
  )
    return;
  const prompt = projection.messages.find((message) => message.id === source.userMessageId);
  if (!prompt || prompt.workflowScript || prompt.idleCompaction || prompt.scheduledTaskId) return;
  const threadId = thread.id;
  const itemId = handoffItemId(source.id);
  const existing = yield* store.getTurnItem({ threadId, itemId });
  if (existing) {
    if (
      existing.type === "system_notice" &&
      existing.botHandoff?.leadId === leadId &&
      existing.botHandoff.projectId === thread.projectId &&
      existing.runId === source.id
    ) {
      return { notice: existing, recorded: true };
    }
    return;
  }
  const provider = projection.providerThreads.find(
    (row) => row.id === source.providerThreadId && row.ownerNodeId === null,
  );
  if (!provider) return;
  const boundary = contextBoundaryOrdinal(projection);
  const current = runs.filter(
    (run) =>
      run.ordinal >= boundary &&
      run.providerThreadId === provider.id &&
      run.startedAt &&
      run.status !== "rolled_back" &&
      run.ordinal <= source.ordinal,
  );
  const runIds = current.map((run) => run.id);
  if (trigger.kind !== "manual") {
    const live = provider.providerSessionId
      ? yield* sessions
          .get(provider.providerSessionId)
          .pipe(Effect.orElseSucceed(() => Option.none()))
      : Option.none();
    const measured = latestNativeContextUsage(projection, provider);
    if (
      !needsFreshSession({
        provider,
        startedAt: source.startedAt,
        measured,
        model: {
          previous: measured?.modelSelection ?? source.modelSelection,
          target: trigger.kind === "next" ? trigger.modelSelection : source.modelSelection,
          session: Option.getOrUndefined(live),
          cwd: thread.worktreePath,
        },
        footprint: yield* store.getSessionFootprint({
          threadId,
          providerThreadId: provider.id,
          runIds,
        }),
        upcoming: trigger.kind === "next" ? trigger.message : undefined,
      })
    )
      return;
  }
  const carried = current.find((run) => run.ordinal === boundary)?.botSession?.handoffId;
  const prior = carried ? yield* store.getTurnItem({ threadId, itemId: carried }) : null;
  const {
    messages,
    checkpoints,
    turnItems,
    subagents: paused,
  } = yield* store.getThreadRecords(
    threadId,
    ["messages", "checkpoints", "turnItems", "subagents"],
    {
      messageRunIds: [source.id],
      messageRoles: ["assistant"],
      checkpointRunIds: runIds,
      pausedAssignmentLimit: 8,
      turnItemRunIds: runIds,
      turnItemTypes: ["system_notice"],
    },
  );
  const checkpoint = checkpoints.findLast(
    (entry) => entry.status === "ready" && entry.runId === source.id,
  );
  const latest = messages.findLast(
    (message) => !message.streaming && message.role === "assistant" && message.runId === source.id,
  );
  const shared = turnItems.findLast(
    (item) =>
      item.type === "system_notice" &&
      item.id.startsWith("side-share:") &&
      item.sideShare?.leadId === leadId,
  );
  const inSession = new Set(runIds);
  const brief = sessionBrief({
    sourceRunId: source.id,
    leadId,
    projectId: thread.projectId,
    branch: thread.branch,
    title: thread.title,
    messages: projection.messages.filter((item) => item.runId && inSession.has(item.runId)),
    previous: prior?.type === "system_notice" ? prior.botHandoff : undefined,
    shared: shared?.type === "system_notice" ? shared.message : undefined,
    result: latest?.text,
    testReport:
      trigger.kind === "manual"
        ? undefined
        : yield* store.getRunTestReport({
            threadId,
            runId: source.id,
            providerThreadId: provider.id,
          }),
    files: checkpoints
      .filter((entry) => entry.status === "ready")
      .reverse()
      .flatMap((entry) => entry.files.map((file) => file.path)),
    checkpoint: checkpoint?.ref,
    tasks: [
      ...projection.subagents.filter(
        (task) =>
          (!task.botPause && task.runId === source.id) ||
          task.status === "running" ||
          task.status === "waiting" ||
          task.status === "pending",
      ),
      ...paused,
    ],
    manual: trigger.kind === "manual" ? trigger.text : undefined,
  });
  const now = yield* DateTime.now;
  const notice: Notice = {
    type: "system_notice",
    threadId,
    id: itemId,
    runId: source.id,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: yield* store.getNextTurnItemOrdinal(threadId),
    status: "completed",
    title: null,
    startedAt: now,
    completedAt: now,
    updatedAt: now,
    level: "info",
    message: "Fresh session",
    botHandoff: brief,
  };
  return { notice, recorded: false };
});
