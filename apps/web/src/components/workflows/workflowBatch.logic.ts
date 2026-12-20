import type { ResolvedProjectScope } from "@t3tools/client-runtime/state/project-profiles";
import type { EnvironmentId, WorkflowBatchTarget, WorkflowRun } from "@t3tools/contracts";
import type { SidebarProjectSnapshot } from "~/sidebarProjectGrouping";
import { workflowLibraryProjectKey } from "./workflowLibrary.logic";

export interface BatchCandidate {
  readonly key: string;
  readonly label: string;
  readonly workspaceRoot?: string;
  readonly target: WorkflowBatchTarget | null;
}

export function batchCandidates(
  scope: ResolvedProjectScope,
  groups: readonly Pick<SidebarProjectSnapshot, "projectKey" | "memberProjects">[],
  allowed: ReadonlySet<EnvironmentId>,
): BatchCandidate[] {
  if (scope.kind !== "profile") return [];
  const selected = new Set([...scope.projectKeys, ...scope.unavailableProjectKeys]);
  const candidates = new Map<string, BatchCandidate>();
  const members = new Set(scope.projectRefs.map(workflowLibraryProjectKey));
  for (const group of groups) {
    if (!selected.delete(group.projectKey)) continue;
    for (const project of group.memberProjects) {
      const { environmentId, id: projectId, workspaceRoot } = project;
      const key = workflowLibraryProjectKey({ environmentId, projectId });
      if (candidates.has(key)) continue;
      const available = members.has(key) && !project.isScratch && allowed.has(environmentId);
      candidates.set(key, {
        key,
        workspaceRoot,
        label: `${project.title} · ${project.environmentLabel ?? environmentId}`,
        target: available ? { environmentId, projectId, workspaceRoot } : null,
      });
    }
  }
  return [
    ...candidates.values(),
    ...[...selected].map((key) => ({ key, label: key, target: null })),
  ];
}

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
