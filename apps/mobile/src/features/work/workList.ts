import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  groupWorkThreads,
  WORK_GROUPS,
  type WorkGroup,
} from "@t3tools/client-runtime/state/work-groups";
import type { EnvironmentId, ProjectId, ScopedProjectRef } from "@t3tools/contracts";

import { scopedProjectKey, scopedThreadKey } from "../../lib/scopedEntities";
import type { HomeProjectScope } from "../home/homeThreadList";

export type WorkListItem =
  | {
      readonly type: "header";
      readonly key: string;
      readonly group: WorkGroup;
      readonly count: number;
    }
  | {
      readonly type: "thread";
      readonly key: string;
      readonly group: WorkGroup;
      readonly thread: EnvironmentThreadShell;
      readonly parentTitle: string | null;
      readonly isLast: boolean;
    }
  | { readonly type: "show-more"; readonly key: string };

/** The open project scope holding one physical project, with its copies on other machines. */
export function findWorkProjectScope(
  scopes: ReadonlyArray<HomeProjectScope>,
  environmentId: EnvironmentId,
  projectId: ProjectId,
): HomeProjectScope | null {
  return (
    pickableProjectGroups(scopes).find((scope) =>
      scope.projectRefs.some(
        (ref) => ref.environmentId === environmentId && ref.projectId === projectId,
      ),
    ) ?? null
  );
}

/** The scope's threads as Work rows: a header per non-empty group, Done cut at `doneLimit`. */
export function buildWorkListItems(input: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly projectRefs: ReadonlyArray<ScopedProjectRef>;
  readonly doneLimit: number;
}): WorkListItem[] {
  const members = new Set(
    input.projectRefs.map((ref) => scopedProjectKey(ref.environmentId, ref.projectId)),
  );
  const threads = input.threads.filter((thread) =>
    members.has(scopedProjectKey(thread.environmentId, thread.projectId)),
  );
  const titles = new Map(
    threads.map((thread) => [scopedThreadKey(thread.environmentId, thread.id), thread.title]),
  );
  const grouped = groupWorkThreads(threads);
  const items: WorkListItem[] = [];
  for (const group of WORK_GROUPS) {
    const all = grouped[group];
    if (all.length === 0) continue;
    items.push({ type: "header", key: `header:${group}`, group, count: all.length });
    const shown = group === "done" ? all.slice(0, input.doneLimit) : all;
    shown.forEach((thread, index) => {
      const parentId = thread.lineage.parentThreadId;
      items.push({
        type: "thread",
        key: `${group}:${scopedThreadKey(thread.environmentId, thread.id)}`,
        group,
        thread,
        parentTitle:
          parentId !== null && thread.lineage.relationshipToParent === "subagent"
            ? (titles.get(scopedThreadKey(thread.environmentId, parentId)) ?? null)
            : null,
        isLast: index === shown.length - 1,
      });
    });
    if (shown.length < all.length) items.push({ type: "show-more", key: `show-more:${group}` });
  }
  return items;
}
