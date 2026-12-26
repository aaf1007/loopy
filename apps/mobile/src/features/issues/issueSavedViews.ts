import type { IssueProjectFilter } from "@t3tools/client-runtime/issue-list";

import type { IssueSavedView } from "../../persistence/mobile-preferences";

export type IssueSavedViewScope = Omit<IssueSavedView, "id" | "name">;

/** The project a view lists; null is every project, as for views saved before the filter existed. */
export function issueViewProject(view: IssueSavedViewScope): IssueProjectFilter | null {
  return view.projectId !== undefined && view.projectEnvironmentId !== undefined
    ? { environmentId: view.projectEnvironmentId, projectId: view.projectId }
    : null;
}

export function issueViewMatches(view: IssueSavedViewScope, scope: IssueSavedViewScope) {
  const key = (value: IssueSavedViewScope) =>
    JSON.stringify([
      value.query.trim(),
      value.state,
      value.involvement,
      value.sort,
      [...value.labels].sort(),
      value.assignee?.login ?? null,
      issueViewProject(value),
    ]);
  return key(view) === key(scope);
}
