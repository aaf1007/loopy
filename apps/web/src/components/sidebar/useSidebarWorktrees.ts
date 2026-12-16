import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentServerConfig } from "@t3tools/client-runtime/connection";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  checkoutKey,
  createWorktreeInventory,
  type InventoryTarget,
  groupWorktreeThreads,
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
const queryFor = (target: InventoryTarget) =>
  vcsEnvironment.listWorktrees({
    environmentId: target.environmentId,
    input: { cwd: target.cwd },
  });

const worktreeInventory = createWorktreeInventory(vcsEnvironment, subscribeDocumentReturn);

export function useSidebarWorktrees(input: {
  readonly folders: readonly ProjectFolder[] | null;
  readonly pinnedThreads: readonly EnvironmentThreadShell[];
  readonly serverConfigs: ReadonlyMap<EnvironmentId, EnvironmentServerConfig>;
  readonly connectedEnvironmentIds: readonly EnvironmentId[];
  readonly routeThreadKey: string | null;
  readonly routeDraft: DraftSessionState | null;
  readonly routeDraftId: string | null;
  readonly drafts: readonly SidebarDraft[];
}) {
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
  const previousCheckouts = useRef(new Map<string, string>());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Launch and branch changes on any client can invalidate the host's checkout list.
  useEffect(() => {
    const changes = new Map<string, Set<string>>();
    for (const folder of input.folders ?? []) {
      for (const thread of folder.allThreads) {
        if (!thread.worktreePath) continue;
        const key = `${thread.environmentId}:${thread.projectId}`;
        const paths = changes.get(key) ?? new Set<string>();
        paths.add(JSON.stringify([thread.worktreePath, thread.branch]));
        changes.set(key, paths);
      }
    }
    const next = new Map<string, string>();
    for (const target of targets) {
      const key = `${target.environmentId}:${target.projectId}`;
      const signature = JSON.stringify([...(changes.get(key) ?? [])].sort());
      const previous = previousCheckouts.current.get(key);
      if (previous !== undefined && previous !== signature)
        appAtomRegistry.refresh(queryFor(target));
      next.set(key, signature);
    }
    previousCheckouts.current = next;
  }, [input.folders, targets]);
  const pinsByProject = new Map<string, EnvironmentThreadShell[]>();
  for (const thread of input.pinnedThreads) {
    if (!thread.worktreePath) continue;
    const key = `${thread.environmentId}:${thread.projectId}`;
    const pinned = pinsByProject.get(key) ?? [];
    pinned.push(thread);
    pinsByProject.set(key, pinned);
  }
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
      });
      const enabled = available && (views[group.projectKey] ?? grouped.worktrees.length > 0);
      const root =
        enabled && !folder.collapsed ? grouped.root : { threads: folder.threads, drafts };
      const checkouts =
        enabled && !folder.collapsed
          ? grouped.worktrees.map((checkout) => {
              const draft = input.routeDraft;
              const active =
                [...checkout.threads, ...checkout.shelfThreads].some(
                  (thread) =>
                    scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)) ===
                    input.routeThreadKey,
                ) ||
                (draft?.worktreePath &&
                  draft.environmentId === checkout.project.environmentId &&
                  draft.projectId === checkout.project.id &&
                  checkoutKey(checkout.project, draft.worktreePath) === checkout.key);
              const expanded =
                !collapsed[checkout.key] || (Boolean(active) && closedHere?.key !== checkout.key);
              return {
                checkout,
                active: Boolean(active),
                expanded,
                threads: expanded ? checkout.threads : [],
                drafts: expanded ? checkout.drafts : [],
              };
            })
          : [];
      const sections = [{ checkout: null, active: false, expanded: true, ...root }, ...checkouts];
      const primary =
        group.memberProjects.length === 1
          ? grouped.roots.get(memberKey(group.memberProjects[0]!))
          : undefined;
      return {
        ...folder,
        sections,
        available,
        enabled,
        primary,
        threads: enabled ? sections.flatMap((section) => section.threads) : folder.threads,
      };
    }) ?? null;
  const setView = (group: SidebarProjectSnapshot, enabled: boolean) => {
    setViews((current) => ({ ...current, [group.projectKey]: enabled }));
  };
  const toggleWorktree = (key: string, expanded: boolean) => {
    setClosedHere(expanded ? { route, key } : null);
    setCollapsed((current) => ({ ...current, [key]: expanded }));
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
  return { folders, setView, toggleWorktree, refreshWorktrees };
}
