import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  isThreadWorking,
  sortWorkingThreadsBySend,
} from "@t3tools/client-runtime/state/thread-inbox";
import { checkoutKey } from "@t3tools/client-runtime/state/worktrees";
import { resolveThreadWorkGroup } from "@t3tools/client-runtime/state/work-groups";
import { resolveSidebarRowStatus } from "../Sidebar.logic";

export interface InboxActivity {
  readonly thread: EnvironmentThreadShell;
  readonly key: string;
  readonly children: readonly InboxActivity[];
  readonly needsYou: boolean;
  readonly working: boolean;
  readonly running: number;
  readonly runningChildren: number;
  readonly agents: number;
  readonly worktrees: number;
  readonly shared: readonly EnvironmentThreadShell[];
  readonly unloaded: boolean;
}

const keyOf = (thread: EnvironmentThreadShell) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

export function buildInboxActivity(
  threads: readonly EnvironmentThreadShell[],
  projects: ReadonlyMap<
    string,
    Pick<EnvironmentProject, "id" | "environmentId" | "workspaceRoot" | "isScratch">
  >,
  delegated: ReadonlySet<string>,
) {
  const children = new Map<string, EnvironmentThreadShell[]>();
  const checkouts = new Map<string, string>();
  const occupants = new Map<string, EnvironmentThreadShell[]>();
  const byKey = new Map<string, InboxActivity>();
  const runningKeys = new Set<string>();
  const live = threads.filter((t) => t.archivedAt == null && t.deletedAt == null);
  for (const thread of live) {
    const key = keyOf(thread);
    const parent =
      thread.lineage.relationshipToParent === "subagent" && thread.lineage.parentThreadId
        ? scopeThreadRef(thread.environmentId, thread.lineage.parentThreadId)
        : delegated.has(key)
          ? thread.delegatedFrom
          : null;
    if (parent) {
      const id = scopedThreadKey(parent);
      const list = children.get(id) ?? [];
      list.push(thread);
      children.set(id, list);
    }
    const running =
      isThreadWorking(thread) && thread.runtime?.status !== "idle" && !thread.blockedOnThreadWait;
    if (running) runningKeys.add(key);
    const project = projects.get(`${thread.environmentId}:${thread.projectId}`);
    if (!project || project.isScratch) continue;
    const checkout = checkoutKey(project, thread.worktreePath ?? project.workspaceRoot);
    checkouts.set(key, checkout);
    if (running) {
      const list = occupants.get(checkout) ?? [];
      list.push(thread);
      occupants.set(checkout, list);
    }
  }

  const visiting = new Set<string>();
  const familyPaths = new Map<string, Set<string>>();
  function visit(thread: EnvironmentThreadShell): InboxActivity {
    const key = keyOf(thread);
    const cached = byKey.get(key);
    if (cached) return cached;
    visiting.add(key);
    const nested = (children.get(key) ?? []).filter((t) => !visiting.has(keyOf(t))).map(visit);
    visiting.delete(key);
    const active = nested.filter((t) => t.thread.settledOverride !== "settled");
    const checkout = checkouts.get(key);
    const paths = new Set<string>();
    if (checkout) paths.add(checkout);
    for (const child of active) {
      const childPaths = familyPaths.get(child.key);
      if (childPaths) for (const path of childPaths) paths.add(path);
      else {
        const path = checkouts.get(child.key);
        if (path) paths.add(path);
      }
    }
    if (active.length) familyPaths.set(key, paths);
    const local = nested.filter((t) => t.thread.lineage.relationshipToParent === "subagent").length;
    // Idle children can be trimmed from the shell until the family is opened.
    const missing = Math.max(0, (thread.source.subagentThreadCount ?? 0) - local);
    const direct = isThreadWorking(thread);
    const needsYou =
      resolveThreadWorkGroup(thread) === "needs-you" ||
      resolveSidebarRowStatus(thread) === "failed" ||
      active.some((t) => t.needsYou);
    const runningChildren = active.reduce((total, child) => total + child.running, 0);
    const running = runningChildren + Number(runningKeys.has(key));
    const peers = checkout && runningKeys.has(key) ? occupants.get(checkout) : undefined;
    const item: InboxActivity = {
      key,
      thread,
      children: nested,
      needsYou,
      running,
      runningChildren,
      working: direct || active.some((t) => t.working),
      agents: active.reduce((n, t) => n + 1 + t.agents, missing),
      worktrees: paths.size,
      unloaded: missing > 0,
      shared: peers && peers.length > 1 ? peers : [],
    };
    byKey.set(key, item);
    return item;
  }
  live.forEach(visit);
  return byKey;
}

export function orderInbox(
  threads: readonly EnvironmentThreadShell[],
  activity: ReadonlyMap<string, InboxActivity>,
) {
  const sorted = sortWorkingThreadsBySend(threads);
  const needs = (t: EnvironmentThreadShell) => activity.get(keyOf(t))?.needsYou;
  return [...sorted.filter(needs), ...sorted.filter((t) => !needs(t))];
}
