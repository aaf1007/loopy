import type { EnvironmentId, ProjectId, StudioSummary } from "@t3tools/contracts";

/** A project whose server keeps saved workflows. */
export interface WorkflowLibraryProject {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly title: string;
  readonly environmentLabel: string;
  readonly workspaceRoot: string;
}

/** What one project's saved workflows are known to be. */
export type WorkflowLibraryEntry =
  | { readonly status: "loading"; readonly items?: ReadonlyArray<StudioSummary> }
  | { readonly status: "ready"; readonly items: ReadonlyArray<StudioSummary> }
  | { readonly status: "failed"; readonly items?: ReadonlyArray<StudioSummary> };

export interface WorkflowLibraryRow {
  readonly project: WorkflowLibraryProject;
  readonly summary: StudioSummary;
}

/** All projects, one server's projects, or one project. */
export interface WorkflowLibraryScope {
  readonly env?: string | undefined;
  readonly project?: string | undefined;
}

export const workflowLibraryProjectKey = (project: {
  readonly environmentId: string;
  readonly projectId: string;
}) => `${project.environmentId}\u0000${project.projectId}`;

export function inWorkflowLibraryScope(
  project: WorkflowLibraryProject,
  scope: WorkflowLibraryScope,
): boolean {
  if (scope.env !== undefined && project.environmentId !== scope.env) return false;
  return scope.project === undefined || project.projectId === scope.project;
}

/** The saved workflows in scope that match `query`, the most recently changed first. */
export function workflowLibraryRows(
  projects: ReadonlyArray<WorkflowLibraryProject>,
  entries: ReadonlyMap<string, WorkflowLibraryEntry>,
  scope: WorkflowLibraryScope,
  query: string,
): ReadonlyArray<WorkflowLibraryRow> {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const rows: Array<WorkflowLibraryRow> = [];
  for (const project of projects) {
    if (!inWorkflowLibraryScope(project, scope)) continue;
    for (const summary of entries.get(workflowLibraryProjectKey(project))?.items ?? []) {
      if (summary.archived) continue;
      const haystack =
        `${summary.name} ${project.title} ${project.environmentLabel}`.toLocaleLowerCase();
      if (words.every((word) => haystack.includes(word))) rows.push({ project, summary });
    }
  }
  return rows.sort((left, right) => right.summary.updatedAt - left.summary.updatedAt);
}

/** The project New workflow saves into without asking: the scoped one, or the only one. */
export function workflowCreateTarget(
  projects: ReadonlyArray<WorkflowLibraryProject>,
  scope: WorkflowLibraryScope,
): WorkflowLibraryProject | null {
  const candidates = projects.filter((project) => inWorkflowLibraryScope(project, scope));
  return candidates.length === 1 ? (candidates[0] ?? null) : null;
}
