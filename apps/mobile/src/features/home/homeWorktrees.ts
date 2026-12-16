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
}) {
  if (input.projects.length === 0)
    return { items: input.items, primary: null, hasWorktrees: false };
  const end = input.items.findIndex((item) => item.type.endsWith("-shelf"));
  const active = end === -1 ? input.items : input.items.slice(0, end);
  const rows = new Map<EnvironmentThreadShell, ThreadListV2ThreadListItem>();
  for (const row of active) {
    if (row.type === "v2-thread" && !row.item.pinned) rows.set(row.item.thread, row);
  }
  const { root, worktrees, roots } = groupWorktreeThreads({
    members: input.projects,
    inventory: input.inventory,
    threads: [...rows.keys()],
    shelfThreads: active.flatMap((row) =>
      row.type === "v2-thread" && row.item.pinned ? [row.item.thread] : [],
    ),
    drafts: [],
  });
  const project = input.projects.length === 1 ? input.projects[0] : undefined;
  const checkout = project && roots.get(`${project.environmentId}:${project.id}`);
  const primary = project && checkout ? { project, checkout } : null;
  if (!worktrees.length) return { items: input.items, primary, hasWorktrees: false };
  const items: ThreadListV2ListItem[] = active.filter(
    (row) => row.type !== "v2-thread" || row.item.pinned,
  );
  for (const thread of root.threads) items.push(rows.get(thread)!);
  for (const group of worktrees) {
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
  }
  if (end !== -1) items.push(...input.items.slice(end));
  return { items, primary, hasWorktrees: true };
}
