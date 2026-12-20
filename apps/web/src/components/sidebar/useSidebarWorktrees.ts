import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentServerConfig } from "@t3tools/client-runtime/connection";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  checkoutKey,
  createWorktreeInventory,
  type InventoryTarget,
  groupWorktreeThreads,
  staleInventoryTargets,
  unsettledCheckoutThreads,
  type WorktreeGroup,
} from "@t3tools/client-runtime/state/worktrees";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useEffect, useRef, useState } from "react";
import type { DraftId, DraftSessionState } from "../../composerDraftStore";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { subscribeDocumentReturn } from "../../lib/documentActivity";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import type {
  SidebarProjectGroupMember,
  SidebarProjectSnapshot,
} from "../../sidebarProjectGrouping";
import { vcsEnvironment } from "../../state/vcs";
import type { useSidebarProfileExpansion } from "./useSidebarProfileView";

const preferences = Schema.Record(Schema.String, Schema.Boolean);
const emptyPreferences: Readonly<Record<string, boolean>> = {};
export type SidebarCheckout = WorktreeGroup<
  SidebarProjectGroupMember,
  EnvironmentThreadShell,
  SidebarDraft
>;
export type SidebarDraft = DraftSessionState & { readonly draftId: DraftId };

interface ProjectFolder {
  readonly group: SidebarProjectSnapshot;
  readonly collapsed: boolean;
  readonly threads: readonly EnvironmentThreadShell[];
  readonly allThreads: readonly EnvironmentThreadShell[];
  readonly hiddenThreads: readonly EnvironmentThreadShell[];
}

const memberKey = (project: SidebarProjectGroupMember) => `${project.environmentId}:${project.id}`;
const threadKey = (thread: EnvironmentThreadShell) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
const queryFor = (target: InventoryTarget) =>
  vcsEnvironment.listWorktrees({
    environmentId: target.environmentId,
    input: { cwd: target.cwd },
  });

const worktreeInventory = createWorktreeInventory(vcsEnvironment, subscribeDocumentReturn);

export function useSidebarWorktrees(input: {
  readonly folders: readonly ProjectFolder[] | null;
  readonly expansion: ReturnType<typeof useSidebarProfileExpansion>;
  /** Every listed shell, including settled, snoozed and delegated threads. */
  readonly threads: readonly EnvironmentThreadShell[];
  readonly pinnedThreads: readonly EnvironmentThreadShell[];
  readonly serverConfigs: ReadonlyMap<EnvironmentId, EnvironmentServerConfig>;
  readonly connectedEnvironmentIds: readonly EnvironmentId[];
  readonly routeThreadKey: string | null;
  /** The open thread itself, where `routeThreadKey` names the row that lists it. */
  readonly shownThreadKey: string | null;
  readonly routeDraft: DraftSessionState | null;
  readonly routeDraftId: string | null;
  readonly drafts: readonly SidebarDraft[];
}) {
  const { expansion } = input;
  const [views, setViews] = useLocalStorage(
    "loopy:sidebar:worktree-views:v1",
    emptyPreferences,
    preferences,
  );
  const [collapsed, setCollapsed] = useLocalStorage(
    "loopy:sidebar:worktrees-collapsed:v1",
    emptyPreferences,
    preferences,
  );
  // In memory, so every session starts with only the checkouts in use.
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(() => new Set());
  const route = input.routeThreadKey ?? input.routeDraftId;
  const [closedHere, setClosedHere] = useState<{ route: string | null; key: string } | null>(null);
  if (closedHere && closedHere.route !== route) setClosedHere(null);

  const supports = (member: SidebarProjectGroupMember) =>
    input.serverConfigs.get(member.environmentId)?.environment?.capabilities?.worktreeInventory ===
    true;
  const targets = (input.folders ?? []).flatMap((folder) =>
    folder.collapsed ||
    folder.group.isScratch ||
    folder.group.archived ||
    views[folder.group.projectKey] === false
      ? []
      : folder.group.memberProjects
          .filter(
            (member) =>
              supports(member) && input.connectedEnvironmentIds.includes(member.environmentId),
          )
          .map((member) => ({
            environmentId: member.environmentId,
            projectId: member.id,
            cwd: member.workspaceRoot,
          })),
  );
  const inventory = useAtomValue(worktreeInventory(targets));
  const unsettled = unsettledCheckoutThreads(input.threads);
  const signatures = useRef(new Map<string, string>());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Launch and branch changes on any client can invalidate the host's checkout list.
  useEffect(() => {
    const next = staleInventoryTargets(signatures.current, targets, unsettled);
    for (const target of next.stale) appAtomRegistry.refresh(queryFor(target));
    signatures.current = next.signatures;
  }, [targets, unsettled]);
  const byProject = (threads: readonly EnvironmentThreadShell[]) => {
    const result = new Map<string, EnvironmentThreadShell[]>();
    for (const thread of threads) {
      if (!thread.worktreePath) continue;
      const key = `${thread.environmentId}:${thread.projectId}`;
      const list = result.get(key) ?? [];
      list.push(thread);
      result.set(key, list);
    }
    return result;
  };
  const pinsByProject = byProject(input.pinnedThreads);
  const unsettledByProject = byProject(unsettled);
  const shownThread =
    input.shownThreadKey === null
      ? undefined
      : input.threads.find((thread) => threadKey(thread) === input.shownThreadKey);
  const open = shownThread ?? input.routeDraft;
  const folders =
    input.folders?.map((folder) => {
      const { group } = folder;
      const available = !group.isScratch && !group.archived && group.memberProjects.some(supports);
      const members = new Set(group.memberProjects.map(memberKey));
      const drafts = input.drafts.filter(
        (draft) =>
          members.has(`${draft.environmentId}:${draft.projectId}`) &&
          (!folder.collapsed || draft.draftId === input.routeDraftId),
      );
      const grouped = groupWorktreeThreads({
        members: group.memberProjects,
        inventory,
        threads: folder.threads,
        shelfThreads: group.memberProjects.flatMap(
          (member) => pinsByProject.get(memberKey(member)) ?? [],
        ),
        drafts,
        inUse: [
          ...group.memberProjects.flatMap(
            (member) => unsettledByProject.get(memberKey(member)) ?? [],
          ),
          open,
        ],
      });
      const enabled =
        available &&
        (views[group.projectKey] ?? grouped.shown.length + grouped.inactive.length > 0);
      const grouping = enabled && !folder.collapsed;
      const openKey =
        open?.worktreePath && members.has(`${open.environmentId}:${open.projectId}`)
          ? checkoutKey(
              { environmentId: open.environmentId, id: open.projectId },
              open.worktreePath,
            )
          : null;
      const section = (checkout: SidebarCheckout) => {
        const active =
          checkout.key === openKey ||
          [...checkout.threads, ...checkout.shelfThreads].some(
            (thread) => threadKey(thread) === input.routeThreadKey,
          );
        const stored = expansion
          ? (expansion.expandedById[`worktree:${checkout.key}`] ?? true)
          : !collapsed[checkout.key];
        const expanded = stored || (active && closedHere?.key !== checkout.key);
        return {
          checkout,
          active,
          expanded,
          threads: expanded ? checkout.threads : [],
          drafts: expanded ? checkout.drafts : [],
        };
      };
      const root = grouping ? grouped.root : { threads: folder.threads, drafts };
      const sections = [
        { checkout: null, active: false, expanded: true, ...root },
        ...(grouping ? grouped.shown.map(section) : []),
      ];
      const showInactive = expansion
        ? (expansion.expandedById[`worktrees:inactive:${group.projectKey}`] ?? false)
        : revealed.has(group.projectKey);
      const primary =
        group.memberProjects.length === 1
          ? grouped.roots.get(memberKey(group.memberProjects[0]!))
          : undefined;
      return {
        ...folder,
        sections,
        // Holds no threads or drafts, so jumps and traversal keep their order.
        inactive: {
          count: grouping ? grouped.inactive.length : 0,
          shown: showInactive,
          sections: grouping && showInactive ? grouped.inactive.map(section) : [],
        },
        available,
        enabled,
        primary,
        threads: enabled ? sections.flatMap((entry) => entry.threads) : folder.threads,
      };
    }) ?? null;
  const setView = (group: SidebarProjectSnapshot, enabled: boolean) => {
    setViews((current) => ({ ...current, [group.projectKey]: enabled }));
  };
  const toggleWorktree = (key: string, expanded: boolean) => {
    setClosedHere(expanded ? { route, key } : null);
    if (expansion) return expansion.setExpanded(`worktree:${key}`, !expanded);
    setCollapsed((current) => ({ ...current, [key]: expanded }));
  };
  const toggleInactiveWorktrees = (projectKey: string) => {
    if (expansion) {
      const key = `worktrees:inactive:${projectKey}`;
      return expansion.setExpanded(key, !expansion.expandedById[key]);
    }
    setRevealed((current) => {
      const next = new Set(current);
      if (!next.delete(projectKey)) next.add(projectKey);
      return next;
    });
  };
  const refreshWorktrees = (group: SidebarProjectSnapshot) => {
    for (const member of group.memberProjects) {
      if (supports(member))
        appAtomRegistry.refresh(
          queryFor({
            environmentId: member.environmentId,
            projectId: member.id,
            cwd: member.workspaceRoot,
          }),
        );
    }
  };
  return { folders, setView, toggleWorktree, toggleInactiveWorktrees, refreshWorktrees };
}
