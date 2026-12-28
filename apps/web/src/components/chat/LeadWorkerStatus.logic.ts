import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { LeadWorker } from "@t3tools/contracts";

type WorkerShell = Pick<
  EnvironmentThreadShell,
  | "id"
  | "bot"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "hasActionableProposedPlan"
  | "pendingSubagentRequest"
> & {
  latestRun: Pick<NonNullable<EnvironmentThreadShell["latestRun"]>, "runId" | "status"> | null;
};

export function workerStatus(worker: LeadWorker, thread?: WorkerShell | null) {
  if (!worker.threadId || !worker.runId) return worker.launchFailed ? "not-started" : "unconfirmed";
  if (thread && (thread.id !== worker.threadId || thread.bot?.id !== worker.bot?.id))
    return "unknown";
  // A follow-up can need a different decision or finish differently than this assignment.
  if (thread?.latestRun?.runId !== worker.runId) return worker.status ?? "unknown";
  if (thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval") return "approval";
  if (thread.hasPendingUserInput || thread.pendingSubagentRequest === "user_input")
    return "question";
  if (thread.hasActionableProposedPlan) return "plan";
  return thread.latestRun.status;
}

export function needsWorkerAttention(status: ReturnType<typeof workerStatus>) {
  return [
    "not-started",
    "unconfirmed",
    "approval",
    "question",
    "plan",
    "failed",
    "interrupted",
  ].includes(status);
}
