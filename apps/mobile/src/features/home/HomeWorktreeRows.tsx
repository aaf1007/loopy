import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { createWorktreeInventory, checkoutLabel } from "@t3tools/client-runtime/state/worktrees";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type VcsCheckout,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { AppState, Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useServerConfigs } from "../../state/entities";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { vcsEnvironment } from "../../state/vcs";
import type { ThreadListV2CheckoutItem, ThreadListV2ListItem } from "../threads/threadListV2";
import type { HomeProjectScope } from "./homeThreadList";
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

export function useHomeWorktrees(input: {
  readonly scope: HomeProjectScope | null;
  readonly environmentId: EnvironmentId | null;
  readonly items: readonly ThreadListV2ListItem[];
}) {
  const servers = useServerConfigs();
  const preferences = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  const settings = AsyncResult.isSuccess(preferences) ? preferences.value : null;
  const projects = (input.scope?.projects ?? []).filter(
    (project) =>
      !project.isScratch &&
      (!input.environmentId || input.environmentId === project.environmentId) &&
      servers.get(project.environmentId)?.environment.capabilities.worktreeInventory === true,
  );
  const inventory = useAtomValue(
    inventoryFor(
      projects.map((project) => ({
        projectId: project.id,
        environmentId: project.environmentId,
        cwd: project.workspaceRoot,
      })),
    ),
  );
  const grouped = groupHomeWorktrees({
    projects,
    inventory,
    items: input.items,
    collapsed: new Set(settings?.collapsedWorktrees),
  });
  const key = input.scope?.key;
  const enabled = grouped.hasWorktrees && !!key && !settings?.flatWorktreeProjects?.includes(key);
  return {
    items: enabled ? grouped.items : input.items,
    available: grouped.hasWorktrees,
    primary: grouped.primary,
    multiHost: projects.length > 1,
    enabled,
    toggleView: () => {
      if (key)
        void save({
          transform: (current) => ({
            flatWorktreeProjects: toggle(current.flatWorktreeProjects, key),
          }),
        });
    },
    toggleCheckout: (id: string) => {
      void save({
        transform: (current) => ({
          collapsedWorktrees: toggle(current.collapsedWorktrees, id),
        }),
      });
    },
  };
}

function NewCheckoutThread(props: {
  readonly project: EnvironmentProject;
  readonly checkout: Pick<VcsCheckout, "branch" | "path" | "head">;
  readonly root?: boolean;
  readonly onStart: StartCheckoutChat;
}) {
  const gt = useGT();
  const canStart = useEnvironmentScope(props.project.environmentId, AuthOrchestrationOperateScope);
  if (!canStart) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("New thread in {checkout}", {
        checkout: checkoutLabel(props.checkout),
      })}
      className="size-11 items-center justify-center rounded-full active:bg-foreground/10"
      onPress={() =>
        props.onStart(props.project, {
          branch: props.checkout.branch,
          worktreePath: props.root ? null : props.checkout.path,
        })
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
          <NewCheckoutThread {...primary} root onStart={props.onStart} />
        </>
      ) : null}
    </View>
  );
}

export function HomeWorktreeRow(props: {
  readonly item: ThreadListV2CheckoutItem;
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
      : item.availability === "unknown"
        ? gt("Checkout unverified")
        : item.working
          ? gt("Working")
          : null;
  return (
    <View className="min-h-12 flex-row items-center pl-4 pr-2">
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
        <NewCheckoutThread project={item.project} checkout={item} onStart={props.onStart} />
      ) : null}
    </View>
  );
}
