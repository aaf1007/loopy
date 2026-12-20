import {
  scopedProjectKey,
  scopeProjectRef,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { effectiveSnoozed, threadWokeAt } from "@t3tools/client-runtime/state/thread-settled";
import type { ScopedProjectRef, ScopedThreadRef } from "@t3tools/contracts";

import { filterSidebarV2VisibleThreads, resolveSidebarRowActivity } from "../Sidebar.logic";
import { projectsLayoutActivity, type ProjectsLayoutDot } from "./projectsLayout.logic";

const priority: Record<ProjectsLayoutDot, number> = {
  attention: 4,
  failed: 3,
  unread: 2,
  working: 1,
};

type ProjectActivityDestination = NonNullable<ReturnType<typeof projectsLayoutActivity>> & {
  readonly projectRef: ScopedProjectRef;
  readonly threadRef: ScopedThreadRef;
};

export interface ProjectActivitySummary {
  readonly counts: Readonly<Record<ProjectActivityDestination["kind"], number>>;
  readonly indicator: ProjectsLayoutDot | null;
  readonly destinations: readonly ProjectActivityDestination[];
}

/** Pass null for All projects. An empty or unresolved selection stays empty. */
export type ProjectActivitySelector = (
  refs: Iterable<ScopedProjectRef> | null,
) => ProjectActivitySummary;

function summarize(
  byProject: ReadonlyMap<string, readonly ProjectActivityDestination[]>,
  refs: Iterable<ScopedProjectRef> | null,
): ProjectActivitySummary {
  const keys = refs === null ? byProject.keys() : new Set(Array.from(refs, scopedProjectKey));
  const counts = {
    approval: 0,
    input: 0,
    request: 0,
    limited: 0,
    woke: 0,
    failed: 0,
    unread: 0,
    working: 0,
  };
  const destinations: ProjectActivityDestination[] = [];
  let indicator: ProjectsLayoutDot | null = null;
  for (const key of keys) {
    for (const row of byProject.get(key) ?? []) {
      destinations.push(row);
      counts[row.kind]++;
      if (indicator === null || priority[row.indicator] > priority[indicator]) {
        indicator = row.indicator;
      }
    }
  }
  return { counts, indicator, destinations };
}

/** Index the tag-filtered quiet shells once, before the sidebar applies its project scope.
 * The runtime already rolls requests from nested agents onto the listed parent.
 */
export function createProjectActivitySelector(input: {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly delegatedUnderParent: ReadonlySet<string>;
  readonly localLastVisitedAtById: Readonly<Record<string, string>>;
  readonly now: string;
}): ProjectActivitySelector {
  const byProject = new Map<string, ProjectActivityDestination[]>();
  const seen = new Set<string>();
  const listed = filterSidebarV2VisibleThreads(input.threads, null, input.delegatedUnderParent);
  for (const thread of listed) {
    if (
      thread.deletedAt !== null ||
      thread.settledOverride === "settled" ||
      effectiveSnoozed(thread, input)
    )
      continue;
    const threadRef = scopeThreadRef(thread.environmentId, thread.id);
    const key = scopedThreadKey(threadRef);
    if (seen.has(key)) continue;
    seen.add(key);

    const activity = resolveSidebarRowActivity(thread, {
      localLastVisitedAt: input.localLastVisitedAtById[key],
      wokeAt: threadWokeAt(thread, input),
    });
    const mark = projectsLayoutActivity(activity);
    if (mark === null) continue;
    const projectRef = scopeProjectRef(thread.environmentId, thread.projectId);
    const projectKey = scopedProjectKey(projectRef);
    const rows = byProject.get(projectKey) ?? [];
    rows.push({ projectRef, threadRef, ...mark });
    byProject.set(projectKey, rows);
  }
  return (refs) => summarize(byProject, refs);
}
