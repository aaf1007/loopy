import {
  buildProjectGroups,
  pickableProjectGroups,
  resolveScratchProjectScopeKey,
} from "@t3tools/client-runtime/state/project-grouping";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  getThreadSortTimestamp,
  toSortableTimestamp,
} from "@t3tools/client-runtime/state/thread-sort";
import type {
  EnvironmentId,
  SidebarProjectGroupingMode,
  SidebarProjectSortOrder,
} from "@t3tools/contracts";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";

import type { HomeProjectScope } from "./homeProjectScope";
import { groupHomeWorktrees } from "./homeWorktrees";
import { m, type MessageResolver } from "../../i18n/messages";
import { scopedThreadKey, scopedProjectKey } from "../../lib/scopedEntities";
import type { Preferences } from "../../persistence/mobile-preferences";
import type { ThreadListV2ListItem, ThreadListV2ThreadListItem } from "../threads/threadListV2";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";

export type { HomeProjectScope };
export type HomeProjectSortOrder = Exclude<SidebarProjectSortOrder, "manual">;

function getProjectSortTimestamp(
  project: EnvironmentProject,
  sortOrder: HomeProjectSortOrder,
): number {
  return sortOrder === "created_at"
    ? (toSortableTimestamp(project.createdAt) ?? Number.NEGATIVE_INFINITY)
    : (toSortableTimestamp(project.updatedAt) ??
        toSortableTimestamp(project.createdAt) ??
        Number.NEGATIVE_INFINITY);
}

export function buildHomeProjectScopes(
  input: {
    readonly projects: ReadonlyArray<EnvironmentProject>;
    readonly environmentId: EnvironmentId | null;
    readonly projectGroupingMode: SidebarProjectGroupingMode;
  },
  resolve: MessageResolver = m,
): ReadonlyArray<HomeProjectScope> {
  const groupProjects = (projects: ReadonlyArray<EnvironmentProject>) =>
    buildProjectGroups(
      {
        projects,
        groupScratchProjects: true,
        settings: {
          sidebarProjectGroupingMode: input.projectGroupingMode,
          sidebarProjectGroupingOverrides: {},
        },
      },
      resolve,
    );
  const allGroups = groupProjects(input.projects);
  const allGroupsByKey = new Map(allGroups.map((group) => [group.key, group]));
  const groups =
    input.environmentId === null
      ? allGroups
      : groupProjects(
          input.projects.filter((project) => project.environmentId === input.environmentId),
        );
  return groups.map((group) => {
    // A pin belongs to the whole project, so a hidden machine's counts too.
    const whole = allGroupsByKey.get(group.key) ?? group;
    return {
      key: group.key,
      title: group.label,
      representative: group.representative,
      projects: group.members.map((member) => member.project),
      allProjects: whole.members.map((member) => member.project),
      projectRefs: group.memberProjectRefs,
      pinned: whole.pinned,
      archived: group.archived,
    };
  });
}

/** The scope the thread list's project filter shows; an archived or unknown key shows all projects. */
export function resolveHomeProjectFilterScope(
  scopes: ReadonlyArray<HomeProjectScope>,
  projects: ReadonlyArray<EnvironmentProject>,
  options: {
    readonly selectedProjectKey: string | null;
    readonly projectGroupingMode: SidebarProjectGroupingMode;
  },
): HomeProjectScope | null {
  // A legacy per-environment scratch key resolves here; the stored value is only
  // rewritten when the user picks a filter.
  const key = resolveScratchProjectScopeKey(options.selectedProjectKey, projects, {
    sidebarProjectGroupingMode: options.projectGroupingMode,
    sidebarProjectGroupingOverrides: {},
  });
  return pickableProjectGroups(scopes).find((scope) => scope.key === key) ?? null;
}

export function findHomeProjectScope(
  scopes: ReadonlyArray<HomeProjectScope>,
  key: string | null,
): HomeProjectScope | null {
  if (key === null) {
    return null;
  }
  return (
    scopes.find((scope) => scope.key === key) ??
    scopes.find((scope) =>
      scope.projectRefs.some(
        (projectRef) => scopedProjectKey(projectRef.environmentId, projectRef.projectId) === key,
      ),
    ) ??
    null
  );
}

export function sortHomeProjectScopes(input: {
  readonly scopes: ReadonlyArray<HomeProjectScope>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly pendingTasks: ReadonlyArray<PendingNewTask>;
  readonly projectSortOrder: HomeProjectSortOrder;
}): ReadonlyArray<HomeProjectScope> {
  const scopeKeyByProjectRef = new Map(
    input.scopes.flatMap((scope) =>
      scope.projectRefs.map(
        (projectRef) =>
          [scopedProjectKey(projectRef.environmentId, projectRef.projectId), scope.key] as const,
      ),
    ),
  );
  const latestActivityByScope = new Map<string, number>();
  const recordActivity = (scopeKey: string | undefined, timestamp: number) => {
    if (!scopeKey || !Number.isFinite(timestamp)) return;
    latestActivityByScope.set(
      scopeKey,
      Math.max(latestActivityByScope.get(scopeKey) ?? Number.NEGATIVE_INFINITY, timestamp),
    );
  };

  for (const thread of input.threads) {
    if (thread.archivedAt !== null) continue;
    recordActivity(
      scopeKeyByProjectRef.get(scopedProjectKey(thread.environmentId, thread.projectId)),
      getThreadSortTimestamp(thread, input.projectSortOrder),
    );
  }
  for (const pendingTask of input.pendingTasks) {
    recordActivity(
      scopeKeyByProjectRef.get(scopedProjectKey(pendingTask.environmentId, pendingTask.projectId)),
      Date.parse(pendingTask.createdAt),
    );
  }

  return Arr.sort(
    input.scopes,
    Order.mapInput(
      Order.Struct({
        timestamp: Order.flip(Order.Number),
        title: Order.String,
        key: Order.String,
      }),
      (scope: HomeProjectScope) => ({
        timestamp:
          latestActivityByScope.get(scope.key) ??
          Math.max(
            ...scope.projects.map((project) =>
              getProjectSortTimestamp(project, input.projectSortOrder),
            ),
          ),
        title: scope.title,
        key: scope.key,
      }),
    ),
  );
}

export interface HomeProjectSectionsInput {
  readonly items: readonly ThreadListV2ListItem[];
  readonly scopes: readonly HomeProjectScope[];
  readonly selectedProject: HomeProjectScope | null;
  readonly searchQuery: string;
}

export function homeProjectSections(
  input: HomeProjectSectionsInput,
  settings: Pick<
    Preferences,
    "groupThreadsByProject" | "collapsedProjectGroups" | "collapsedWorktrees"
  > | null,
) {
  if (
    settings?.groupThreadsByProject === false ||
    input.searchQuery.trim() ||
    input.selectedProject ||
    input.scopes.length === 0
  ) {
    return { showProjects: false, items: input.items };
  }
  return {
    showProjects: true,
    items: groupHomeProjects(
      input.items,
      input.scopes,
      new Set(settings?.collapsedProjectGroups),
      new Set(settings?.collapsedWorktrees),
    ),
  };
}

export function groupHomeProjects(
  items: readonly ThreadListV2ListItem[],
  scopes: readonly HomeProjectScope[],
  collapsed: ReadonlySet<string>,
  collapsedWorktrees: ReadonlySet<string> = new Set(),
): ThreadListV2ListItem[] {
  const rowsByProject = new Map<string, ThreadListV2ThreadListItem[]>();
  const sections = scopes.map((scope) => {
    const rows: ThreadListV2ThreadListItem[] = [];
    for (const ref of scope.projectRefs) {
      rowsByProject.set(scopedProjectKey(ref.environmentId, ref.projectId), rows);
    }
    return { scope, rows };
  });
  const result: ThreadListV2ListItem[] = [];
  // Shelf members use the same row type as active threads. Keep the entire suffix intact.
  let index = 0;
  for (const row of items) {
    if (row.type.endsWith("-shelf")) break;
    index++;
    if (row.type === "v2-thread" && !row.item.pinned) {
      const { environmentId, projectId } = row.item.thread;
      const rows = rowsByProject.get(scopedProjectKey(environmentId, projectId));
      if (rows) {
        rows.push(row);
        continue;
      }
    }
    result.push(row);
  }
  for (const { scope, rows } of sections) {
    const expanded = !collapsed.has(scope.key);
    result.push({
      type: "v2-project",
      key: `project:${scope.key}`,
      scopeKey: scope.key,
      title: scope.title,
      project: scope.projects.length === 1 ? scope.representative : null,
      scope,
      count: rows.length,
      expanded,
    });
    if (expanded) {
      // Use the branch metadata already in the shell. Only a focused project polls Git.
      const grouped = groupHomeWorktrees({
        projects: scope.projects,
        items: rows,
        collapsed: collapsedWorktrees,
        inventory: new Map(),
      });
      for (const [index, row] of grouped.items.entries()) {
        result.push(
          row.type === "v2-thread"
            ? {
                ...row,
                nested: true,
                showTrailingDivider: grouped.items[index + 1]?.type === "v2-thread",
              }
            : row,
        );
      }
    }
  }
  return result.concat(items.slice(index));
}

export function groupHomeAgents(threads: readonly EnvironmentThreadShell[]) {
  const groups = new Map<string, EnvironmentThreadShell[]>();
  for (const thread of threads) {
    if (thread.archivedAt !== null || thread.lineage.sideChat) continue;
    const parent =
      thread.lineage.relationshipToParent === "subagent" && thread.lineage.parentThreadId
        ? { environmentId: thread.environmentId, threadId: thread.lineage.parentThreadId }
        : thread.delegatedFrom;
    if (!parent) continue;
    const key = scopedThreadKey(parent.environmentId, parent.threadId);
    const children = groups.get(key);
    if (children) children.push(thread);
    else groups.set(key, [thread]);
  }
  for (const children of groups.values()) {
    children.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  }
  return groups;
}
