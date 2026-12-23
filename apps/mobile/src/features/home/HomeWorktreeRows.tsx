import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  createWorktreeInventory,
  checkoutLabel,
  type InventoryTarget,
  staleInventoryTargets,
  unsettledCheckoutThreads,
} from "@t3tools/client-runtime/state/worktrees";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type VcsCheckout,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { AppState, Pressable, View } from "react-native";

import { ProjectFavicon } from "../../components/ProjectFavicon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { appAtomRegistry } from "../../state/atom-registry";
import { useServerConfigs } from "../../state/entities";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { vcsEnvironment } from "../../state/vcs";
import type {
  ThreadListV2CheckoutItem,
  ThreadListV2ProjectItem,
  ThreadListV2InactiveCheckoutsItem,
  ThreadListV2ListItem,
} from "../threads/threadListV2";
import { HomeProjectMenu } from "./HomeProjectMenu";
import { groupHomeProjects, type HomeProjectScope } from "./homeThreadList";
import { groupHomeWorktrees } from "./homeWorktrees";

export type StartCheckoutChat = (
  project: EnvironmentProject,
  checkout?: { branch: string | null; worktreePath: string | null },
) => void;

const inventoryFor = createWorktreeInventory(vcsEnvironment, (refresh) => {
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "active") refresh();
  });
  return () => subscription.remove();
});

function toggle(values: readonly string[] = [], key: string) {
  return values.includes(key) ? values.filter((value) => value !== key) : [...values, key];
}

const refreshInventory = (target: InventoryTarget) =>
  appAtomRegistry.refresh(
    vcsEnvironment.listWorktrees({
      environmentId: target.environmentId,
      input: { cwd: target.cwd },
    }),
  );

export function useHomeWorktrees(input: {
  readonly scope: HomeProjectScope | null;
  readonly environmentId: EnvironmentId | null;
  readonly items: readonly ThreadListV2ListItem[];
  /** Every shell: unsettled work anywhere, and the selected thread, keep a checkout listed. */
  readonly threads: readonly EnvironmentThreadShell[];
  readonly openThreadKey: string | null;
}) {
  const servers = useServerConfigs();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  const settings = AsyncResult.isSuccess(preferences) ? preferences.value : null;
  // In memory, so every session starts with only the checkouts in use.
  const [revealed, setRevealed] = useState<string | null>(null);
  const projects = (input.scope?.projects ?? []).filter(
    (project) =>
      !project.isScratch &&
      (!input.environmentId || input.environmentId === project.environmentId) &&
      servers.get(project.environmentId)?.environment.capabilities.worktreeInventory === true,
  );
  const targets = projects.map((project) => ({
    projectId: project.id,
    environmentId: project.environmentId,
    cwd: project.workspaceRoot,
  }));
  const inventory = useAtomValue(inventoryFor(targets));
  const unsettled = unsettledCheckoutThreads(input.threads);
  const signatures = useRef(new Map<string, string>());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Launch and branch changes on any client can invalidate the host's checkout list.
  useEffect(() => {
    const next = staleInventoryTargets(signatures.current, targets, unsettled);
    for (const target of next.stale) refreshInventory(target);
    signatures.current = next.signatures;
  }, [signatures, targets, unsettled]);
  const selected =
    input.openThreadKey === null
      ? undefined
      : input.threads.find(
          (thread) => scopedThreadKey(thread.environmentId, thread.id) === input.openThreadKey,
        );
  const key = input.scope?.key;
  const grouped = groupHomeWorktrees({
    projects,
    inventory,
    items: input.items,
    collapsed: new Set(settings?.collapsedWorktrees),
    inUse: [...unsettled, selected],
    showInactive: key !== undefined && revealed === key,
  });
  const enabled = grouped.hasWorktrees && !!key && !settings?.flatWorktreeProjects?.includes(key);
  return {
    items: enabled ? grouped.items : input.items,
    available: grouped.hasWorktrees,
    primary: grouped.primary,
    multiHost: projects.length > 1,
    enabled,
    toggleInactive: () => setRevealed((current) => (current === key ? null : (key ?? null))),
    toggleView: () => {
      if (key)
        void save({
          transform: (current) => ({
            flatWorktreeProjects: toggle(current.flatWorktreeProjects, key),
          }),
        });
    },
  };
}

function NewThreadButton(props: {
  readonly project: EnvironmentProject;
  readonly checkout?: Pick<VcsCheckout, "branch" | "path" | "head">;
  readonly root?: boolean;
  readonly onStart: StartCheckoutChat;
}) {
  const gt = useGT();
  const canStart = useEnvironmentScope(props.project.environmentId, AuthOrchestrationOperateScope);
  if (!canStart) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        props.checkout
          ? gt("New thread in {checkout}", {
              checkout: checkoutLabel(props.checkout),
            })
          : gt("New thread in {project}", { project: props.project.title })
      }
      className="size-11 items-center justify-center rounded-full active:bg-foreground/10"
      onPress={() =>
        props.onStart(
          props.project,
          props.checkout
            ? {
                branch: props.checkout.branch,
                worktreePath: props.root ? null : props.checkout.path,
              }
            : undefined,
        )
      }
    >
      <SymbolView name="plus" size={18} tintColorClassName="accent-icon-muted" />
    </Pressable>
  );
}

export function HomeWorktreeHeader(props: {
  readonly worktrees: ReturnType<typeof useHomeWorktrees>;
  readonly onStart: StartCheckoutChat;
}) {
  const gt = useGT();
  const { available, primary, enabled, toggleView } = props.worktrees;
  if (!available) return null;
  return (
    <View className="min-h-11 flex-row items-center gap-2 pl-5 pr-2">
      <Pressable
        onPress={toggleView}
        accessibilityRole="switch"
        accessibilityLabel={gt("Group by worktree")}
        accessibilityState={{ checked: enabled }}
        className="min-h-11 flex-row items-center gap-1.5"
      >
        <SymbolView
          name={enabled ? "arrow.branch" : "bubble.left.and.bubble.right"}
          size={16}
          tintColorClassName="accent-icon-muted"
        />
        <Text textRole="footnote" className="font-t3-medium">
          {enabled ? gt("Worktrees") : gt("Threads")}
        </Text>
        <SymbolView
          name="arrow.left.arrow.right"
          size={11}
          tintColorClassName="accent-icon-muted"
        />
      </Pressable>
      <View className="flex-1" />
      {enabled && primary ? (
        <>
          <Text numberOfLines={1} textRole="label" className="shrink text-foreground-muted">
            {checkoutLabel(primary.checkout)}
          </Text>
          <NewThreadButton {...primary} root onStart={props.onStart} />
        </>
      ) : null}
    </View>
  );
}

export function HomeWorktreeRow(props: {
  readonly item: ThreadListV2CheckoutItem;
  readonly inProject?: boolean;
  readonly host?: string | undefined;
  readonly onStart: StartCheckoutChat;
  readonly onToggle: (key: string) => void;
}) {
  const gt = useGT();
  const { item } = props;
  const label = checkoutLabel(item);
  const state =
    item.availability === "missing"
      ? gt("Checkout unavailable")
      : item.availability === "unknown" && !props.inProject
        ? gt("Checkout unverified")
        : item.working
          ? gt("Working")
          : null;
  return (
    <View
      className={
        props.inProject
          ? "ml-4 min-h-12 flex-row items-center border-l border-foreground/10 pl-4 pr-2"
          : "min-h-12 flex-row items-center pl-4 pr-2"
      }
    >
      <Pressable
        onPress={() => props.onToggle(item.key)}
        accessibilityRole="button"
        accessibilityState={{ expanded: item.expanded }}
        className="min-h-12 flex-1 flex-row items-center gap-2 rounded-lg pr-1 active:bg-foreground/5"
      >
        <SymbolView
          name={item.expanded ? "chevron.down" : "chevron.right"}
          size={12}
          tintColorClassName="accent-icon-muted"
        />
        <SymbolView name="arrow.branch" size={17} tintColorClassName="accent-icon-muted" />
        <View className="flex-1 py-1">
          <Text numberOfLines={1} ellipsizeMode="middle" textRole="body" className="font-t3-medium">
            {label}
          </Text>
          {state || props.host ? (
            <Text textRole="caption" numberOfLines={1} className="text-foreground-muted">
              {[props.host, state].filter(Boolean).join(" · ")}
            </Text>
          ) : null}
        </View>
        <Text textRole="label" className="text-foreground-muted">
          {item.count}
        </Text>
      </Pressable>
      {item.availability === "ready" ? (
        <NewThreadButton project={item.project} checkout={item} onStart={props.onStart} />
      ) : null}
    </View>
  );
}

export function HomeInactiveWorktreesRow(props: {
  readonly item: ThreadListV2InactiveCheckoutsItem;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const { item } = props;
  return (
    <Pressable
      onPress={props.onToggle}
      accessibilityRole="button"
      accessibilityState={{ expanded: item.expanded }}
      className="min-h-11 flex-row items-center gap-2 rounded-lg pl-4 pr-2 active:bg-foreground/5"
    >
      <SymbolView
        name={item.expanded ? "chevron.up" : "chevron.down"}
        size={12}
        tintColorClassName="accent-icon-muted"
      />
      <Text numberOfLines={1} textRole="label" className="flex-1 text-foreground-muted">
        {item.expanded
          ? gt("Show fewer worktrees")
          : gt(
              "{count, plural, one {Show {count} more worktree} other {Show {count} more worktrees}}",
              { count: item.count },
            )}
      </Text>
    </Pressable>
  );
}

export function HomeProjectRow({
  item,
  onToggle,
  onStart,
}: {
  readonly item: ThreadListV2ProjectItem;
  readonly onToggle: (key: string) => void;
  readonly onStart: StartCheckoutChat;
}) {
  const { project, scope } = item;
  const { representative } = scope;
  const header = (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: item.expanded }}
      onPress={() => onToggle(item.scopeKey)}
      className="min-h-12 flex-row items-center gap-2 rounded-lg pr-2 active:bg-foreground/5"
    >
      <SymbolView
        name={item.expanded ? "chevron.down" : "chevron.right"}
        size={12}
        tintColorClassName="accent-icon-muted"
      />
      {representative.isScratch ? (
        <SymbolView name="folder" size={17} tintColorClassName="accent-icon-muted" />
      ) : (
        <ProjectFavicon
          environmentId={representative.environmentId}
          projectTitle={representative.title}
          workspaceRoot={representative.workspaceRoot}
          faviconPath={representative.faviconPath}
          projectIcon={representative.projectIcon}
          size={17}
        />
      )}
      <Text numberOfLines={1} textRole="body" className="flex-1 font-t3-medium">
        {item.title}
      </Text>
      {scope.pinned ? (
        <SymbolView name="pin" size={12} tintColorClassName="accent-icon-muted" />
      ) : null}
      <Text textRole="label" className="text-foreground-muted">
        {item.count}
      </Text>
    </Pressable>
  );
  return (
    <View className="min-h-12 flex-row items-center pl-4 pr-2">
      <View className="min-w-0 flex-1">
        {representative.isScratch ? (
          header
        ) : (
          <HomeProjectMenu scope={scope}>{header}</HomeProjectMenu>
        )}
      </View>
      {project ? <NewThreadButton project={project} onStart={onStart} /> : null}
    </View>
  );
}

export function useHomeProjectSections(input: {
  readonly items: readonly ThreadListV2ListItem[];
  readonly scopes: readonly HomeProjectScope[];
  readonly selectedProject: HomeProjectScope | null;
  readonly searchQuery: string;
}) {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  const collapsed = AsyncResult.isSuccess(preferences)
    ? preferences.value.collapsedProjectGroups
    : undefined;
  const showProjects =
    !input.searchQuery.trim() && !input.selectedProject && input.scopes.length > 0;
  return {
    showProjects,
    items: showProjects
      ? groupHomeProjects(
          input.items,
          input.scopes,
          new Set(collapsed),
          new Set(
            AsyncResult.isSuccess(preferences) ? preferences.value.collapsedWorktrees : undefined,
          ),
        )
      : input.items,
    toggleCheckout: (id: string) => {
      void save({
        transform: (current) => ({
          collapsedWorktrees: toggle(current.collapsedWorktrees, id),
        }),
      });
    },
    toggleProject: (id: string) => {
      void save({
        transform: (current) => ({
          collapsedProjectGroups: toggle(current.collapsedProjectGroups, id),
        }),
      });
    },
  };
}
