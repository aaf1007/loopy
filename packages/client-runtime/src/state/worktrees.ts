import {
  isListedThreadLineage,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
  type VcsCheckout,
} from "@t3tools/contracts";
import { normalizeProjectPathForComparison } from "@t3tools/shared/path";

import { AsyncResult, Atom } from "effect/reactivity";
import type { EnvironmentThreadShell } from "./models.ts";
import type { createVcsEnvironmentAtoms } from "./vcs.ts";

export interface InventoryTarget {
  readonly environmentId: EnvironmentId;
  readonly projectId: string;
  readonly cwd: string;
}

export function createWorktreeInventory<R, E>(
  vcs: Pick<ReturnType<typeof createVcsEnvironmentAtoms<R, E>>, "listWorktrees">,
  onReturn: (refresh: () => void) => () => void,
) {
  const inventory = Atom.family((key: string) => {
    const targets = JSON.parse(key) as InventoryTarget[];
    const queries = targets.map((target) => ({
      scope: `${target.environmentId}:${target.projectId}`,
      atom: vcs.listWorktrees({ environmentId: target.environmentId, input: { cwd: target.cwd } }),
    }));
    const wake = Atom.make((get) => {
      if (queries.length > 0) {
        get.addFinalizer(
          onReturn(() => {
            for (const { atom } of queries) get.refresh(atom);
          }),
        );
      }
    });
    return Atom.make((get) => {
      get(wake);
      const result = new Map<string, readonly VcsCheckout[]>();
      for (const { scope, atom } of queries) {
        const data = get(atom);
        if (AsyncResult.isSuccess(data)) result.set(scope, data.value);
      }
      return result;
    }).pipe(Atom.withLabel("worktree-inventory"));
  });
  return (targets: readonly InventoryTarget[]) => inventory(JSON.stringify(targets));
}

export function checkoutLabel(checkout: Pick<VcsCheckout, "branch" | "path" | "head">): string {
  const folder = checkout.path.split(/[\\/]/).at(-1) || checkout.path;
  return checkout.branch ?? (checkout.head ? `${folder} · ${checkout.head.slice(0, 7)}` : folder);
}

interface Project {
  readonly id: ProjectId;
  readonly environmentId: EnvironmentId;
  readonly workspaceRoot: string;
}

interface Located {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly worktreePath: string | null;
  readonly branch: string | null;
}

interface Settleable extends Located {
  readonly archivedAt: string | null;
  readonly settledOverride: "settled" | "active" | null;
}

/** Threads in linked checkouts that are not settled, including snoozed and delegated ones. */
export function unsettledCheckoutThreads<T extends Settleable>(threads: readonly T[]): T[] {
  return threads.filter(
    (thread) =>
      thread.worktreePath !== null &&
      thread.archivedAt === null &&
      thread.settledOverride !== "settled",
  );
}

/** Inventories to refetch because a thread moved to another checkout or branch since `previous`. */
export function staleInventoryTargets(
  previous: ReadonlyMap<string, string>,
  targets: readonly InventoryTarget[],
  threads: readonly Located[],
) {
  const paths = new Map<string, Set<string>>();
  for (const item of threads) {
    if (!item.worktreePath) continue;
    const scope = `${item.environmentId}:${item.projectId}`;
    const entries = paths.get(scope) ?? new Set<string>();
    entries.add(JSON.stringify([item.worktreePath, item.branch]));
    paths.set(scope, entries);
  }
  const signatures = new Map<string, string>();
  const stale: InventoryTarget[] = [];
  for (const target of targets) {
    const scope = `${target.environmentId}:${target.projectId}`;
    const signature = JSON.stringify([...(paths.get(scope) ?? [])].sort());
    const before = previous.get(scope);
    if (before !== undefined && before !== signature) stale.push(target);
    signatures.set(scope, signature);
  }
  return { signatures, stale };
}

export function checkoutKey(project: Pick<Project, "environmentId" | "id">, path: string): string {
  return JSON.stringify([
    project.environmentId,
    project.id,
    normalizeProjectPathForComparison(path),
  ]);
}

type CheckoutPeer = Pick<
  EnvironmentThreadShell,
  | "environmentId"
  | "projectId"
  | "id"
  | "title"
  | "worktreePath"
  | "archivedAt"
  | "settledOverride"
  | "lineage"
> & { readonly source: Pick<EnvironmentThreadShell["source"], "activityRunStatus"> };

export function sharedCheckout(input: {
  readonly project: Project;
  readonly threadId?: ThreadId;
  readonly worktreePath: string | null;
  readonly threads: readonly CheckoutPeer[];
}) {
  const { project } = input;
  const path = normalizeProjectPathForComparison(input.worktreePath ?? project.workspaceRoot);
  let idle: CheckoutPeer | undefined;
  for (const thread of input.threads) {
    if (
      thread.id === input.threadId ||
      !isListedThreadLineage(thread.lineage) ||
      thread.environmentId !== project.environmentId ||
      thread.projectId !== project.id ||
      normalizeProjectPathForComparison(thread.worktreePath ?? project.workspaceRoot) !== path
    )
      continue;
    if (thread.source.activityRunStatus != null) return { title: thread.title, busy: true };
    if (!thread.archivedAt && thread.settledOverride !== "settled") idle ??= thread;
  }
  return idle ? { title: idle.title, busy: false } : null;
}

export interface WorktreeGroup<P, T, D> {
  readonly key: string;
  readonly project: P;
  readonly path: string;
  readonly branch: string | null;
  readonly head: string | null;
  readonly availability: "ready" | "unknown" | "missing";
  readonly threads: T[];
  readonly shelfThreads: T[];
  readonly drafts: D[];
}

/**
 * Git supplies current names and empty checkouts. Keep conversations visible after a move or
 * disconnect. A linked checkout with no threads, drafts or `inUse` work is `inactive`.
 */
export function groupWorktreeThreads<
  P extends Project,
  T extends Located,
  D extends Located,
>(input: {
  readonly members: readonly P[];
  readonly inventory: ReadonlyMap<string, readonly VcsCheckout[]>;
  readonly threads: readonly T[];
  readonly shelfThreads?: readonly T[];
  readonly drafts: readonly D[];
  /** Work listed elsewhere, or open, that keeps its checkout shown; it never adds a checkout. */
  readonly inUse?: readonly (Located | null | undefined)[];
}) {
  type Group = WorktreeGroup<P, T, D>;
  const linked = new Map<string, Group>();
  const root = { threads: [] as T[], shelfThreads: [] as T[], drafts: [] as D[] };
  const roots = new Map<string, VcsCheckout>();
  const byProject = new Map<string, P>();
  const known = new Set<string>();
  const primaryPaths = new Set<string>();
  for (const project of input.members) {
    const key = `${project.environmentId}:${project.id}`;
    byProject.set(key, project);
    primaryPaths.add(checkoutKey(project, project.workspaceRoot));
    const checkouts = input.inventory.get(key);
    if (!checkouts) continue;
    known.add(key);
    for (const checkout of checkouts) {
      const id = checkoutKey(project, checkout.path);
      if (checkout.isProjectRoot) {
        primaryPaths.add(id);
        roots.set(key, checkout);
      } else {
        linked.set(id, {
          key: id,
          project,
          path: checkout.path,
          branch: checkout.branch,
          head: checkout.head,
          threads: [],
          shelfThreads: [],
          drafts: [],
          availability: "ready",
        });
      }
    }
  }
  const destination = (item: Located) => {
    const scope = `${item.environmentId}:${item.projectId}`;
    const project = byProject.get(scope);
    const path = item.worktreePath;
    if (!project || !path) return root;
    const key = checkoutKey(project, path);
    if (primaryPaths.has(key)) return root;
    const existing = linked.get(key);
    if (existing) return existing;
    const group: Group = {
      key,
      project,
      path,
      branch: item.branch,
      head: null,
      threads: [],
      shelfThreads: [],
      drafts: [],
      availability: known.has(scope) ? "missing" : "unknown",
    };
    linked.set(key, group);
    return group;
  };
  for (const thread of input.threads) destination(thread).threads.push(thread);
  for (const thread of input.shelfThreads ?? []) destination(thread).shelfThreads.push(thread);
  for (const draft of input.drafts) destination(draft).drafts.push(draft);
  const inUse = new Set<string>();
  for (const item of input.inUse ?? []) {
    const project = item && byProject.get(`${item.environmentId}:${item.projectId}`);
    if (project && item.worktreePath) inUse.add(checkoutKey(project, item.worktreePath));
  }
  const shown: Group[] = [];
  const inactive: Group[] = [];
  const sorted = [...linked.values()].sort(
    (left, right) =>
      (left.branch ?? left.path).localeCompare(right.branch ?? right.path) ||
      left.key.localeCompare(right.key),
  );
  for (const group of sorted) {
    const busy =
      group.threads.length > 0 ||
      group.shelfThreads.length > 0 ||
      group.drafts.length > 0 ||
      inUse.has(group.key);
    (busy ? shown : inactive).push(group);
  }
  return { root, roots, shown, inactive };
}

/** The worktree only this thread uses, which deleting the thread would leave behind. */
export function getOrphanedWorktreePathForThread(
  threads: ReadonlyArray<Pick<EnvironmentThreadShell, "id" | "worktreePath">>,
  threadId: ThreadId,
): string | null {
  const targetThread = threads.find((thread) => thread.id === threadId);
  if (!targetThread) {
    return null;
  }

  const targetWorktreePath = targetThread.worktreePath?.trim();
  if (!targetWorktreePath) {
    return null;
  }

  // Threads can store one worktree as `/repo/wt` and `/repo/wt/`, and
  // confirming deletion force-removes the checkout for every thread on it.
  const targetKey = normalizeProjectPathForComparison(targetWorktreePath);
  const isShared = threads.some(
    (thread) =>
      thread.id !== threadId &&
      thread.worktreePath !== null &&
      normalizeProjectPathForComparison(thread.worktreePath) === targetKey,
  );

  return isShared ? null : targetWorktreePath;
}
