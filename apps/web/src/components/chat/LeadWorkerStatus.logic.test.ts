import { ProviderInstanceId, RunId, ThreadId, type LeadWorker } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { needsWorkerAttention, workerStatus } from "@t3tools/client-runtime/state/threadLeads";

const thread = {
  id: ThreadId.make("worker"),
  latestRun: { runId: RunId.make("assigned"), status: "waiting" as const },
  hasPendingUserInput: false,
  hasPendingApprovals: true,
  hasActionableProposedPlan: false,
};
const worker: LeadWorker = {
  threadId: thread.id,
  runId: thread.latestRun.runId,
  task: "Review",
  requestId: "83ef6473-58e8-4a5a-81a9-5236f860d951",
  instanceId: ProviderInstanceId.make("codex"),
  model: "test",
  status: "failed",
  bot: null,
};

it("follows blockers only for the assigned worker and run", () => {
  expect(workerStatus(worker, thread)).toBe("approval");
  expect(
    workerStatus(worker, { ...thread, hasPendingApprovals: false, hasPendingUserInput: true }),
  ).toBe("question");
  const later = {
    ...thread,
    latestRun: { runId: RunId.make("later"), status: "completed" as const },
  };
  expect(workerStatus(worker, later)).toBe("failed");
  expect(needsWorkerAttention(workerStatus({ ...worker, status: "completed" }, later))).toBe(false);
  expect(workerStatus(worker, { ...thread, id: ThreadId.make("another") })).toBe("unknown");
  const missing = { ...worker, threadId: null, runId: null };
  expect(workerStatus(missing, thread)).toBe("unconfirmed");
  expect(workerStatus({ ...missing, launchFailed: true })).toBe("not-started");
});
