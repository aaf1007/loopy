import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  dropIntoThreadPane,
  positionThreadPanes,
  resizeThreadSplit,
  threadDropPreview,
  threadPanes,
  updateThreadPane,
  type ThreadPane,
} from "./threadLayout";

const ref = (id: string, environment = "local") => ({
  environmentId: EnvironmentId.make(environment),
  threadId: ThreadId.make(id),
});
const original: ThreadPane = {
  kind: "pane",
  id: 0,
  target: { kind: "server", threadRef: ref("a") },
};
const size = { width: 1200, height: 800 };

describe("sidebar thread drops", () => {
  it.each([
    ["left", 10, 400],
    ["right", 1190, 400],
    ["top", 600, 10],
    ["bottom", 600, 790],
  ] as const)("the %s preview matches the pane after drop", (zone, x, y) => {
    const preview = threadDropPreview(
      { left: 240, top: 42, ...size },
      { x: x + 240, y: y + 42 },
      false,
    );
    expect(preview?.zone).toBe(zone);
    const layout = dropIntoThreadPane(original, { paneId: 0, ref: ref("b"), zone, newId: 1 });
    const { panes } = positionThreadPanes(layout, size);
    const bounds = panes.find(({ pane }) => pane.id === 1)!.bounds;
    expect(preview?.bounds).toEqual({ ...bounds, left: bounds.left + 240, top: bounds.top + 42 });
  });

  it("uses the center for replacement only after splitting and respects the available room", () => {
    const bounds = { left: 0, top: 0, width: 480, height: 700 };
    const center = { x: 240, y: 350 };
    expect(threadDropPreview(bounds, center, false)).toBeNull();
    expect(threadDropPreview(bounds, center, true)).toEqual({ zone: "center", bounds });
    expect(threadDropPreview(bounds, { x: 5, y: 350 }, true)).toBeNull();
    expect(threadDropPreview(bounds, { x: 240, y: 650 }, true)?.zone).toBe("bottom");
    expect(threadDropPreview({ ...bounds, height: 540 }, { x: 240, y: 520 }, true)).toBeNull();
  });

  it("distinguishes environments and keeps only one pane for an open thread", () => {
    const drop = { paneId: 0, ref: ref("a", "remote"), zone: "left", newId: 1 } as const;
    const layout = dropIntoThreadPane(original, drop);
    expect(threadPanes(layout)).toHaveLength(2);
    expect(dropIntoThreadPane(layout, { ...drop, newId: 2 })).toBe(layout);
    const replaced = dropIntoThreadPane(layout, { ...drop, ref: ref("b"), zone: "center" });
    const [left, right] = threadPanes(replaced);
    expect(left).toBe(threadPanes(layout)[0]);
    expect(right).toMatchObject({ id: 0, target: { threadRef: ref("b") } });
  });

  it("reserves room for nested panes when the outer divider moves and collapses only the closed branch", () => {
    const root = dropIntoThreadPane(original, {
      paneId: 0,
      ref: ref("b"),
      zone: "right",
      newId: 1,
    });
    const nested = dropIntoThreadPane(root, { paneId: 0, ref: ref("c"), zone: "left", newId: 2 });
    const resized = resizeThreadSplit(nested, 1, 0.1);
    const { panes } = positionThreadPanes(resized, { ...size, width: 1600 });
    expect(panes.map(({ bounds }) => bounds.width)).toEqual([320, 320, 960]);
    const narrow = positionThreadPanes(resized, { ...size, width: 900 });
    expect(narrow.panes.map(({ bounds }) => bounds.width)).toEqual([300, 300, 300]);
    expect(narrow.fits).toBe(false);
    expect(positionThreadPanes(resized, { ...size, width: 960 }).fits).toBe(true);
    expect(updateThreadPane(nested, 2, () => null)).toEqual(root);
    expect(updateThreadPane(root, 1, () => null)).toBe(original);
  });
});
