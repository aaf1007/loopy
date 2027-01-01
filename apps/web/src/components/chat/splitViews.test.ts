import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { DraftId } from "../../composerDraftStore";
import type { ThreadRouteTarget } from "../../threadRoutes";
import {
  layoutThreadSelection,
  positionThreadPanes,
  resizeThreadSplit,
  threadPanes,
} from "./threadLayout";
import {
  addGroup,
  createSplitViewStore,
  currentGroup,
  dissolveGroup,
  emptyViews,
  focusedPane,
  movePane,
  promoteSplitDrafts,
  removePane,
  restoreSplitViews,
  routeSplitViews,
  startupChats,
} from "./splitViews";

const size = { width: 1240, height: 800 };
const thread = (id: string, env = "local") =>
  ({
    kind: "server",
    threadRef: { environmentId: EnvironmentId.make(env), threadId: ThreadId.make(id) },
  }) as const;
const layout = (...targets: ThreadRouteTarget[]) => layoutThreadSelection(targets, size)!;
const first = layout(thread("1"), thread("2"), thread("3"));
const second = layout(thread("4"), thread("5"), thread("6"), thread("7"));
const both = addGroup(addGroup(emptyViews, first, 0), second, 0);

describe("split views", () => {
  it("opens an outside thread on its own and preserves the saved dividers and focus", () => {
    const resized = resizeThreadSplit(first, first.id, 0.4);
    const views = addGroup(addGroup(emptyViews, resized, 0), second, 0);
    const active = routeSplitViews(routeSplitViews(views, thread("2")), thread("6"));
    const saved = restoreSplitViews(JSON.parse(JSON.stringify(active)));
    expect(focusedPane(currentGroup(saved)!).target).toEqual(thread("6"));
    expect(saved.groups[0]!.layout).toEqual(resized);
    const opened = routeSplitViews(saved, thread("6"));
    const outside = thread("2", "other");
    const standalone = routeSplitViews({ ...opened, maximized: true }, outside);
    expect(standalone.current).toBeNull();
    expect(standalone.maximized).toBe(false);
    expect(standalone.groups).toEqual(saved.groups);
    const next = addGroup(standalone, layout(outside, thread("8")), 0);
    expect(focusedPane(currentGroup(next)!).target).toEqual(outside);
    const back = routeSplitViews(next, thread("2"));
    expect(currentGroup(back)?.layout).toEqual(resized);
    expect(back.groups[1]).toEqual(saved.groups[1]);
    expect(back.groups[2]).toEqual(currentGroup(next));
  });
  it("prefers the focused split, keeps its neighbors as fallbacks and does not undo a close", () => {
    const active = routeSplitViews(both, thread("2"));
    expect(startupChats(restoreSplitViews(active))).toEqual([
      thread("2"),
      thread("1"),
      thread("3"),
    ]);
    expect(startupChats(active)).toEqual([]);
    expect(startupChats(routeSplitViews(active, thread("outside")))).toEqual([]);
  });
  it("opens an unrelated startup URL without editing any saved group", () => {
    const state = routeSplitViews(restoreSplitViews(both), thread("external"));
    expect(state.current).toBeNull();
    expect(state.groups).toEqual(both.groups);
  });
  it("follows an old draft history entry back to its existing pane without overwriting a sibling", () => {
    const draft = { kind: "draft", draftId: DraftId.make("old") } as const;
    const redirects = { old: thread("1").threadRef };
    const before = routeSplitViews(both, thread("2"));
    const back = routeSplitViews(before, draft, redirects);
    const sent = routeSplitViews(back, thread("1"), redirects);
    expect(currentGroup(sent)?.layout).toEqual(first);
    expect(focusedPane(currentGroup(sent)!).target).toEqual(thread("1"));
    expect(restoreSplitViews(JSON.parse(JSON.stringify(sent))).groups).toEqual(both.groups);
  });
  it("keeps unaffected saved groups when a legacy group contains a duplicate thread", () => {
    const broken = { ...both.groups[0], layout: layout(thread("1"), thread("1")) };
    const restored = restoreSplitViews({ ...both, groups: [broken, both.groups[1]] });
    expect(restored.groups).toEqual([both.groups[1]]);
  });
  it("does not let an older tab's focus change overwrite a later group or rename", () => {
    const one = createSplitViewStore();
    const previous = one.getState();
    try {
      one.setState(routeSplitViews(addGroup(emptyViews, first, 0), thread("1")));
      const two = createSplitViewStore();
      two.setState((s) => routeSplitViews(s, thread("1")));
      one.setState((s) =>
        addGroup({ ...s, groups: [{ ...s.groups[0]!, name: "Renamed" }] }, second, 0),
      );
      two.setState((s) => routeSplitViews(s, thread("2")));
      const restored = createSplitViewStore().getState();
      expect(restored.groups.map((g) => g.layout)).toEqual([first, second]);
      expect(restored.groups[0]?.name).toBe("Renamed");
      expect(focusedPane(currentGroup(restored)!).target).toEqual(thread("2"));
    } finally {
      one.setState(previous, true);
    }
  });
  it("moves into the shorter row when splitting the largest pane would hide all the others", () => {
    const bounds = { width: 999, height: 800 };
    const grid = layout(thread("4"), thread("5"), thread("6"), thread("7"), thread("8"));
    const resized = resizeThreadSplit(grid, grid.id, 0.625);
    const views = addGroup(addGroup(emptyViews, first, 0), resized, 3);
    const [source, destination] = views.groups;
    const moved = movePane(views, source!, focusedPane(source!), destination!, bounds);
    const result = moved.groups[1]!;
    const positions = positionThreadPanes(result.layout, bounds);
    expect(positions.panes).toHaveLength(6);
    expect(positions.fits).toBe(true);
    expect(positions.dividers[0]?.offset).toBe(500);
    expect(focusedPane(result).target).toEqual(thread("7"));
  });
  it("reflows a wide layout after narrowing the window and refuses a move if even a grid is too large", () => {
    const wide = layoutThreadSelection([thread("4"), thread("5"), thread("6")], {
      width: 960,
      height: 300,
    })!;
    const views = addGroup(addGroup(emptyViews, first, 0), wide, 2);
    const source = views.groups[0]!;
    const move = (width: number) =>
      movePane(views, source, focusedPane(source), views.groups[1]!, { width, height: 600 });
    expect(move(639)).toBe(views);
    const dest = move(640).groups[1]!;
    expect(positionThreadPanes(dest.layout, { width: 640, height: 600 }).fits).toBe(true);
    expect(focusedPane(dest).target).toEqual(thread("6"));
    expect(threadPanes(dest.layout).map((p) => p.target)).toEqual([
      thread("4"),
      thread("5"),
      thread("6"),
      thread("1"),
    ]);
  });
  it("receives another tab's edits without jumping focus or reviving a removed group", () => {
    const owner = createSplitViewStore();
    const previous = owner.getState();
    try {
      owner.setState(routeSplitViews(both, thread("1")));
      const peer = createSplitViewStore();
      peer.setState((s) => routeSplitViews(s, thread("2")));
      owner.setState((s) => routeSplitViews(s, thread("5")));
      peer.refresh();
      expect(focusedPane(currentGroup(peer.getState())!).target).toEqual(thread("2"));
      expect(focusedPane(currentGroup(createSplitViewStore().getState())!).target).toEqual(
        thread("5"),
      );
      owner.setState((s) => dissolveGroup(s, 2));
      peer.setState((s) => routeSplitViews(s, thread("3")));
      expect(
        createSplitViewStore()
          .getState()
          .groups.map((g) => g.id),
      ).toEqual([1]);
    } finally {
      owner.setState(previous, true);
    }
  });
  it("moves a pane once, keeps the destination focus and dissolves a single remaining pane", () => {
    const state = routeSplitViews(both, thread("2"));
    const group = currentGroup(state)!;
    const dest = state.groups[1]!;
    const moved = movePane(state, group, focusedPane(group), dest, size);
    expect(focusedPane(moved.groups[1]!).target).toEqual(thread("4"));
    expect(
      moved.groups
        .flatMap((g) => threadPanes(g.layout))
        .filter((p) => p.target === focusedPane(group).target),
    ).toHaveLength(1);
    const remaining = currentGroup(moved)!;
    expect(focusedPane(remaining).target).toEqual(thread("1"));
    const closed = removePane(moved, remaining, 0);
    expect(closed.groups).toHaveLength(1);
    expect(closed.current).toBeNull();
    expect(dissolveGroup(closed, dest.id).groups).toHaveLength(0);
  });
  it("promotes a draft after a different group has taken focus", () => {
    const draft = { kind: "draft", draftId: DraftId.make("pending") } as const;
    const state = addGroup(addGroup(emptyViews, layout(draft, thread("2")), 0), second, 0);
    const sent = promoteSplitDrafts(state, { pending: thread("1").threadRef }, thread("4"), null);
    expect(focusedPane(sent.groups[0]!).target).toEqual(thread("1"));
    expect(currentGroup(sent)).toBe(state.groups[1]);
  });
  it("focuses a sending draft opened from search before its redirect is finalized", () => {
    const draft = { kind: "draft", draftId: DraftId.make("pending") } as const;
    const initial = addGroup(emptyViews, layout(draft, thread("2")), 1);
    const state = routeSplitViews(initial, thread("2"));
    const sending = { pending: { promotedTo: thread("1").threadRef } };
    expect(promoteSplitDrafts(state, {}, thread("2"), sending)).toBe(state);
    const promoted = promoteSplitDrafts(state, {}, thread("1"), sending);
    const selected = currentGroup(routeSplitViews(promoted, thread("1")))!;
    expect(selected.activeId).toBe(0);
    expect(threadPanes(selected.layout).map((p) => p.target)).toEqual([thread("1"), thread("2")]);
  });
  it("rejects malformed storage and duplicate group membership", () => {
    expect(restoreSplitViews({ groups: [{}], current: 1 })).toEqual(emptyViews);
    expect(
      restoreSplitViews({ ...both, groups: [...both.groups, { ...both.groups[0], id: 3 }] }),
    ).toEqual(restoreSplitViews(both));
    expect(addGroup(both, layout(thread("1"), thread("8")), 0)).toBe(both);
  });
  it.each([
    [3, 320, 900],
    [3, 960, 300],
    [4, 640, 600],
    [5, 960, 600],
    [9, 960, 900],
    [10, 1600, 600],
  ])("fits %i panes in %i × %i without hiding any", (count, width, height) => {
    const targets = Array.from({ length: count }, (_, index) => thread(String(index)));
    const result = layoutThreadSelection(targets, { width, height })!;
    expect(positionThreadPanes(result, { width, height }).fits).toBe(true);
    expect(threadPanes(result).map((p) => p.target)).toEqual(targets);
  });
  it("refuses to create a group that would immediately collapse into single-pane mode", () => {
    expect(
      layoutThreadSelection([thread("a"), thread("b"), thread("c")], { width: 639, height: 899 }),
    ).toBeNull();
  });
});
