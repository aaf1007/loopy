import type { WorkflowRun } from "@t3tools/contracts";

export function latestBatchRuns(runs: readonly WorkflowRun[], batchId: string): WorkflowRun[] {
  const byTarget = new Map<number, WorkflowRun>();
  for (const run of runs) {
    const batch = run.studio?.batch;
    if (batch?.batchId !== batchId) continue;
    const previous = byTarget.get(batch.index)?.studio?.batch;
    if (!previous || batch.attempt > previous.attempt) byTarget.set(batch.index, run);
  }
  return [...byTarget.entries()].sort(([left], [right]) => left - right).map(([, run]) => run);
}
