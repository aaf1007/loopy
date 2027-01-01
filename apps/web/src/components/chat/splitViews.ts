import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { ScopedThreadRef } from "@t3tools/contracts";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import { create } from "zustand";

import { DraftId } from "../../composerDraftStore";
import { readLocalStorageValue, writeLocalStorageValue } from "../../hooks/useLocalStorage";
import type { ThreadRouteTarget } from "../../threadRoutes";
import {
  canFitThreadPanes,
  layoutThreadGrid,
  nextPaneId,
  paneTargetKey,
  positionThreadPanes,
  threadPanes,
  updateThreadPane,
  type ThreadLayout,
  type ThreadPane,
} from "./threadLayout";

export interface SplitView {
  readonly id: number;
  readonly name: string;
  readonly layout: ThreadLayout;
  readonly activeId: number;
}

export interface SplitViews {
  readonly groups: readonly SplitView[];
  readonly current: number | null;
  readonly routeKey: string | null;
  readonly maximized: boolean;
}

const targetSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("draft"), draftId: DraftId }),
  Schema.Struct({ kind: Schema.Literal("server"), threadRef: ScopedThreadRef }),
]);
const layoutSchema = Schema.suspend((): Schema.Schema<ThreadLayout> =>
  Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("pane"),
      id: Schema.Int,
      target: targetSchema,
    }),
    Schema.Struct({
      kind: Schema.Literal("split"),
      id: Schema.Int,
      axis: Schema.Literals(["x", "y"]),
      ratio: Schema.Finite,
      first: layoutSchema,
      second: layoutSchema,
    }),
  ]),
);
const isSaved = Schema.is(
  Schema.Struct({
    groups: Schema.Array(
      Schema.Struct({
        id: Schema.Int,
        name: Schema.String,
        layout: layoutSchema,
        activeId: Schema.Int,
      }),
    ),
    current: Schema.NullOr(Schema.Int),
  }),
);

const lastChatKey = "loopy:last-chat:v1";
const lastChat = Schema.NullOr(targetSchema);

export function rememberChat(target: ThreadRouteTarget) {
  writeLocalStorageValue(lastChatKey, target, null, lastChat);
}

export function startupChats(state: SplitViews) {
  // Returning to / in this tab after closing a chat must not reopen it.
  if (state.routeKey !== null) return [];
  const group = currentGroup(state);
  if (group) {
    const active = focusedPane(group);
    return [active, ...threadPanes(group.layout).filter((pane) => pane.id !== active.id)].map(
      (pane) => pane.target,
    );
  }
  const target = readLocalStorageValue(lastChatKey, null, lastChat);
  return target ? [target] : [];
}

const storageKey = "loopy:split-views:v1";
export const emptyViews: SplitViews = {
  groups: [],
  current: null,
  routeKey: null,
  maximized: false,
};

export function restoreSplitViews(raw: unknown): SplitViews {
  if (!isSaved(raw)) return emptyViews;
  const seen = new Set<string>();
  const ids = new Set<number>();
  const groups = raw.groups.filter((group) => {
    const panes = threadPanes(group.layout);
    if (ids.has(group.id) || panes.length < 2 || !panes.some((p) => p.id === group.activeId))
      return false;
    const paneIds = new Set<number>();
    const members = new Set<string>();
    for (const pane of panes) {
      const key = paneTargetKey(pane.target);
      if (seen.has(key) || members.has(key) || paneIds.has(pane.id)) return false;
      members.add(key);
      paneIds.add(pane.id);
    }
    ids.add(group.id);
    for (const key of members) seen.add(key);
    return true;
  });
  return {
    ...emptyViews,
    groups,
    current: ids.has(raw.current ?? -1) ? raw.current : null,
  };
}

function readViews() {
  return restoreSplitViews(readLocalStorageValue(storageKey, null, Schema.Unknown));
}

// Tabs share groups, but a storage event must never switch the chat being typed in.
function keepLocalFocus(local: SplitViews, stored: SplitViews): SplitViews {
  if (local.routeKey === null) return stored;
  const group = groupContaining(stored, local.routeKey);
  const pane =
    group &&
    threadPanes(group.layout).find((item) => paneTargetKey(item.target) === local.routeKey);
  const next =
    group && pane && pane.id !== group.activeId
      ? replaceGroup(stored, { ...group, activeId: pane.id })
      : stored;
  return {
    ...next,
    current: group?.id ?? null,
    routeKey: local.routeKey,
    maximized: local.maximized && group?.id === local.current,
  };
}

// A background tab can write before it receives the other tab's storage event.
function mergeViewChanges(stored: SplitViews, previous: SplitViews, local: SplitViews) {
  const groups = stored.groups.flatMap((remote) => {
    const before = previous.groups.find((g) => g.id === remote.id);
    if (!before) return [remote];
    const edited = local.groups.find((g) => g.id === remote.id);
    if (!edited) return [];
    const layout = edited.layout === before.layout ? remote.layout : edited.layout;
    const activeId = edited.activeId === before.activeId ? remote.activeId : edited.activeId;
    return [
      {
        ...remote,
        name: edited.name === before.name ? remote.name : edited.name,
        layout,
        activeId: threadPanes(layout).some((pane) => pane.id === activeId)
          ? activeId
          : layout === remote.layout
            ? remote.activeId
            : edited.activeId,
      },
    ];
  });
  let current = local.current;
  for (const group of local.groups) {
    if (previous.groups.some((g) => g.id === group.id)) continue;
    const id = groups.some((g) => g.id === group.id)
      ? Math.max(...groups.map((g) => g.id)) + 1
      : group.id;
    groups.push({ ...group, id });
    if (current === group.id) current = id;
  }
  const merged = restoreSplitViews({ groups, current });
  if (local.routeKey !== previous.routeKey) return keepLocalFocus(local, merged);
  return { ...merged, routeKey: local.routeKey, maximized: local.maximized };
}

export function createSplitViewStore() {
  let saved = readViews();
  const store = create<SplitViews>(() => saved);
  let syncing = false;
  function apply(state: SplitViews) {
    syncing = true;
    try {
      store.setState(state, true);
    } finally {
      syncing = false;
    }
  }
  store.subscribe((state, previous) => {
    if (syncing || (state.groups === previous.groups && state.current === previous.current)) return;
    const latest = readViews();
    const next = Equal.equals(latest.groups, saved.groups)
      ? state
      : mergeViewChanges(latest, previous, state);
    saved = next;
    writeLocalStorageValue(
      storageKey,
      { groups: next.groups, current: next.current },
      null,
      Schema.Unknown,
    );
    if (next !== state) apply(next);
  });
  return Object.assign(store, {
    refresh() {
      const latest = readViews();
      if (Equal.equals(latest.groups, saved.groups)) return;
      saved = latest;
      apply(keepLocalFocus(store.getState(), latest));
    },
  });
}

export const useSplitViews = createSplitViewStore();
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("storage", (event) => {
    if (event.key === storageKey || event.key === null) useSplitViews.refresh();
  });
}

export function focusedPane(group: SplitView): ThreadPane {
  return threadPanes(group.layout).find((p) => p.id === group.activeId)!;
}

export function currentGroup(state: SplitViews) {
  return state.groups.find((group) => group.id === state.current);
}

export function groupContaining(state: SplitViews, key: string) {
  return state.groups.find((group) =>
    threadPanes(group.layout).some((p) => paneTargetKey(p.target) === key),
  );
}

function replaceGroup(state: SplitViews, group: SplitView): SplitViews {
  return { ...state, groups: state.groups.map((item) => (item.id === group.id ? group : item)) };
}

export function addGroup(state: SplitViews, layout: ThreadLayout, activeId: number): SplitViews {
  if (
    layout.kind === "pane" ||
    threadPanes(layout).some((p) => groupContaining(state, paneTargetKey(p.target)))
  )
    return state;
  const id = Math.max(0, ...state.groups.map((g) => g.id)) + 1;
  const group = { id, name: "", layout, activeId };
  return { ...state, groups: [...state.groups, group], current: id, maximized: false };
}

export function dissolveGroup(state: SplitViews, id: number): SplitViews {
  return {
    ...state,
    groups: state.groups.filter((group) => group.id !== id),
    ...(state.current === id ? { current: null, maximized: false } : {}),
  };
}

export function removePane(state: SplitViews, group: SplitView, paneId: number): SplitViews {
  const layout = updateThreadPane(group.layout, paneId, () => null);
  if (!layout || layout.kind === "pane") return dissolveGroup(state, group.id);
  const activeId = paneId === group.activeId ? threadPanes(layout)[0]!.id : group.activeId;
  const next = replaceGroup(state, { ...group, layout, activeId });
  return state.current === group.id ? { ...next, maximized: false } : next;
}

export function movePane(
  state: SplitViews,
  source: SplitView,
  pane: ThreadPane,
  destination: SplitView,
  size: { width: number; height: number },
): SplitViews {
  if (source.id === destination.id) return state;
  const { panes } = positionThreadPanes(destination.layout, size);
  if (!canFitThreadPanes(panes.length + 1, size)) return state;
  const id = nextPaneId(destination.layout);
  const incoming = { ...pane, id };
  const moved = removePane(state, source, pane.id);
  // Keep existing dividers wherever possible, including an uneven row that still has room.
  const area = ({ bounds }: (typeof panes)[number]) => bounds.width * bounds.height;
  for (const tile of panes.toSorted((a, b) => area(b) - area(a))) {
    const horizontal = tile.bounds.width >= tile.bounds.height;
    const axes = horizontal ? (["x", "y"] as const) : (["y", "x"] as const);
    for (const axis of axes) {
      const layout = updateThreadPane(destination.layout, tile.pane.id, (first) => ({
        kind: "split",
        id,
        axis,
        ratio: 0.5,
        first,
        second: incoming,
      }))!;
      if (positionThreadPanes(layout, size).fits)
        return replaceGroup(moved, { ...destination, layout });
    }
  }
  const layout = layoutThreadGrid([...threadPanes(destination.layout), incoming], size);
  return layout ? replaceGroup(moved, { ...destination, layout }) : state;
}

export function routeSplitViews(
  saved: SplitViews,
  route: ThreadRouteTarget,
  redirects: Readonly<Record<string, ScopedThreadRef>> | null = null,
  drafts: Readonly<Record<string, { promotedTo?: ScopedThreadRef | null }>> | null = null,
): SplitViews {
  // Back can revisit the draft URL after its server thread is already in another pane.
  const ref = route.kind === "draft" ? redirects?.[route.draftId] : null;
  const target: ThreadRouteTarget = ref ? { kind: "server", threadRef: ref } : route;
  const state = redirects ? promoteSplitDrafts(saved, redirects, target, drafts) : saved;
  const routeKey = paneTargetKey(target);
  if (state.routeKey === routeKey) return state;
  const group = groupContaining(state, routeKey);
  if (group) {
    const activeId = threadPanes(group.layout).find(
      (p) => paneTargetKey(p.target) === routeKey,
    )!.id;
    const next = group.activeId === activeId ? state : replaceGroup(state, { ...group, activeId });
    return {
      ...next,
      current: group.id,
      routeKey,
      maximized: group.id === state.current && state.maximized,
    };
  }
  return { ...state, current: null, routeKey, maximized: false };
}

export function updateGroup(group: SplitView) {
  useSplitViews.setState((state) => replaceGroup(state, group));
}

export function promoteSplitDrafts(
  state: SplitViews,
  redirects: Readonly<Record<string, ScopedThreadRef>>,
  route: ThreadRouteTarget,
  drafts: Readonly<Record<string, { promotedTo?: ScopedThreadRef | null }>> | null,
): SplitViews {
  let next = state;
  for (const group of state.groups) {
    let layout = group.layout;
    for (const pane of threadPanes(layout)) {
      if (
        pane.target.kind !== "draft" ||
        (route.kind === "draft" && route.draftId === pane.target.draftId)
      )
        continue;
      // Search or a pane click can open the new thread before its draft redirect is finalized.
      const pending = drafts?.[pane.target.draftId]?.promotedTo;
      const threadRef =
        pending && scopedThreadKey(pending) === paneTargetKey(route)
          ? pending
          : redirects[pane.target.draftId];
      if (!threadRef) continue;
      layout = updateThreadPane(layout, pane.id, (item) => ({
        ...item,
        target: { kind: "server", threadRef },
      }))!;
    }
    if (layout !== group.layout) next = replaceGroup(next, { ...group, layout });
  }
  return next;
}

export function forgetSplitTarget(key: string) {
  const state = useSplitViews.getState();
  const group = groupContaining(state, key);
  if (!group) return;
  const panes = threadPanes(group.layout);
  const pane = panes.find((p) => paneTargetKey(p.target) === key)!;
  useSplitViews.setState(removePane(state, group, pane.id));
  return {
    wasFocused: state.current === group.id && group.activeId === pane.id,
    sibling: panes.find((other) => other.id !== pane.id)!.target,
  };
}
