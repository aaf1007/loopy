import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { groupWorktreeThreads } from "@t3tools/client-runtime/state/worktrees";
import type { VcsCheckout } from "@t3tools/contracts";

import type { ThreadListV2ListItem, ThreadListV2ThreadListItem } from "../threads/threadListV2";

export function groupHomeWorktrees(input: {
  readonly projects: readonly EnvironmentProject[];
  readonly inventory: ReadonlyMap<string, readonly VcsCheckout[]>;
  readonly items: readonly ThreadListV2ListItem[];
  readonly collapsed: ReadonlySet<string>;
  /** Unsettled threads anywhere and the selected thread, which keep their checkouts listed. */
  readonly inUse?: readonly (EnvironmentThreadShell | undefined)[];
  readonly showInactive?: boolean;
}) {
  if (input.projects.length === 0)
    return { items: input.items, primary: null, hasWorktrees: false };
  const end = input.items.findIndex((item) => item.type.endsWith("-shelf"));
  const active = end === -1 ? input.items : input.items.slice(0, end);
  const rows = new Map<EnvironmentThreadShell, ThreadListV2ThreadListItem>();
  const pinned: EnvironmentThreadShell[] = [];
  const pending = [];
  for (const row of active) {
    if (row.type === "v2-thread") {
      if (row.item.pinned) pinned.push(row.item.thread);
      else rows.set(row.item.thread, row);
    }
    if (row.type !== "v2-pending") continue;
    const task = row.pendingTask;
    const workspace = task.kind === "draft" ? task.draft.workspaceSelection : task.creation;
    if (!workspace?.worktreePath) continue;
    pending.push({
      environmentId: task.environmentId,
      projectId: task.projectId,
      worktreePath: workspace.worktreePath,
      branch: workspace.branch,
    });
  }
  const { root, shown, inactive, roots } = groupWorktreeThreads({
    members: input.projects,
    inventory: input.inventory,
    threads: [...rows.keys()],
    shelfThreads: pinned,
    drafts: [],
    // Pending tasks keep their own rows at the top, even when their checkout is collapsed.
    inUse: [...(input.inUse ?? []), ...pending],
  });
  const project = input.projects.length === 1 ? input.projects[0] : undefined;
  const checkout = project && roots.get(`${project.environmentId}:${project.id}`);
  const primary = project && checkout ? { project, checkout } : null;
  if (shown.length + inactive.length === 0)
    return { items: input.items, primary, hasWorktrees: false };
  const items: ThreadListV2ListItem[] = active.filter(
    (row) => row.type !== "v2-thread" || row.item.pinned,
  );
  for (const thread of root.threads) items.push(rows.get(thread)!);
  const pushCheckout = (group: (typeof shown)[number]) => {
    const key = `checkout:${group.key}`;
    const expanded = !input.collapsed.has(key);
    items.push({
      type: "v2-checkout",
      key,
      project: group.project,
      branch: group.branch,
      path: group.path,
      head: group.head,
      availability: group.availability,
      count: group.threads.length,
      expanded,
      working: group.threads.some(isThreadWorking) || group.shelfThreads.some(isThreadWorking),
    });
    if (expanded) {
      for (const thread of group.threads) items.push({ ...rows.get(thread)!, nested: true });
    }
  };
  shown.forEach(pushCheckout);
  if (inactive.length > 0) {
    items.push({
      type: "v2-inactive-checkouts",
      key: "v2-inactive-checkouts",
      count: inactive.length,
      expanded: input.showInactive === true,
    });
    if (input.showInactive) inactive.forEach(pushCheckout);
  }
  if (end !== -1) items.push(...input.items.slice(end));
  return { items, primary, hasWorktrees: true };
}
