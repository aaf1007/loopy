import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import type { ThreadRouteTarget } from "../../threadRoutes";

export type ThreadDropZone = "left" | "right" | "top" | "bottom" | "center";

export interface ThreadPane {
  readonly kind: "pane";
  readonly id: number;
  readonly target: ThreadRouteTarget;
}

interface Split {
  readonly kind: "split";
  readonly id: number;
  readonly axis: "x" | "y";
  readonly ratio: number;
  readonly first: ThreadLayout;
  readonly second: ThreadLayout;
}

export type ThreadLayout = ThreadPane | Split;

interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

const PANE_MIN_WIDTH = 320;
// Leave a readable line of the latest reply between the header fade and the composer.
const PANE_MIN_HEIGHT = 300;

function fitsPane(size: Pick<Box, "width" | "height">) {
  return size.width >= PANE_MIN_WIDTH && size.height >= PANE_MIN_HEIGHT;
}

export function threadSplitOptions(size: Pick<Box, "width" | "height">) {
  return {
    right: fitsPane({ width: size.width / 2, height: size.height }),
    bottom: fitsPane({ width: size.width, height: size.height / 2 }),
  };
}

export function paneTargetKey(target: ThreadRouteTarget) {
  return target.kind === "server" ? scopedThreadKey(target.threadRef) : `draft:${target.draftId}`;
}

export function threadPanes(layout: ThreadLayout): ThreadPane[] {
  return layout.kind === "pane"
    ? [layout]
    : [...threadPanes(layout.first), ...threadPanes(layout.second)];
}

export function updateThreadPane(
  layout: ThreadLayout,
  id: number,
  update: (pane: ThreadPane) => ThreadLayout | null,
): ThreadLayout | null {
  if (layout.kind === "pane") return layout.id === id ? update(layout) : layout;
  const first = updateThreadPane(layout.first, id, update);
  const second = updateThreadPane(layout.second, id, update);
  if (!first || !second) return first ?? second;
  return first === layout.first && second === layout.second ? layout : { ...layout, first, second };
}

export function dropIntoThreadPane(
  layout: ThreadLayout,
  input: { paneId: number; ref: ScopedThreadRef; zone: ThreadDropZone; newId: number },
): ThreadLayout {
  const { paneId, zone, ref, newId } = input;
  if (threadPanes(layout).some((pane) => paneTargetKey(pane.target) === scopedThreadKey(ref)))
    return layout;
  const target = { kind: "server", threadRef: ref } as const;
  return (
    updateThreadPane(layout, paneId, (pane) => {
      if (zone === "center") return { ...pane, target };
      const incoming: ThreadPane = { kind: "pane", id: newId, target };
      const before = zone === "left" || zone === "top";
      return {
        kind: "split",
        id: newId,
        axis: zone === "left" || zone === "right" ? "x" : "y",
        ratio: 0.5,
        first: before ? incoming : pane,
        second: before ? pane : incoming,
      };
    }) ?? layout
  );
}

export function resizeThreadSplit(layout: ThreadLayout, id: number, ratio: number): ThreadLayout {
  if (layout.kind === "pane") return layout;
  if (layout.id === id) return { ...layout, ratio };
  return {
    ...layout,
    first: resizeThreadSplit(layout.first, id, ratio),
    second: resizeThreadSplit(layout.second, id, ratio),
  };
}

export function threadDropPreview(
  box: Box,
  point: { x: number; y: number },
  tiled: boolean,
): { zone: ThreadDropZone; bounds: Box } | null {
  const x = (point.x - box.left) / box.width;
  const y = (point.y - box.top) / box.height;
  if (x < 0 || x > 1 || y < 0 || y > 1 || !box.width || !box.height) return null;
  const horizontal = Math.min(x, 1 - x);
  const vertical = Math.min(y, 1 - y);
  if (Math.min(horizontal, vertical) > 0.3) {
    return tiled ? { zone: "center", bounds: box } : null;
  }
  const options = threadSplitOptions(box);
  if (horizontal < vertical) {
    if (!options.right) return null;
    const width = box.width / 2;
    return {
      zone: x < 0.5 ? "left" : "right",
      bounds: { ...box, width, left: box.left + (x < 0.5 ? 0 : width) },
    };
  }
  if (!options.bottom) return null;
  const height = box.height / 2;
  return {
    zone: y < 0.5 ? "top" : "bottom",
    bounds: { ...box, height, top: box.top + (y < 0.5 ? 0 : height) },
  };
}

export interface ThreadDivider {
  readonly id: number;
  readonly axis: Split["axis"];
  readonly bounds: Box;
  readonly offset: number;
  readonly min: number;
  readonly max: number;
}

function minimumSize(node: ThreadLayout, axis: Split["axis"]): number {
  if (node.kind === "pane") return axis === "x" ? PANE_MIN_WIDTH : PANE_MIN_HEIGHT;
  const first = minimumSize(node.first, axis);
  const second = minimumSize(node.second, axis);
  return node.axis === axis ? first + second : Math.max(first, second);
}

// Keep the React children flat. Reparenting a chat when it splits would remount its editor and timeline.
export function positionThreadPanes(layout: ThreadLayout, size: { width: number; height: number }) {
  const panes: Array<{ pane: ThreadPane; bounds: Box }> = [];
  const dividers: ThreadDivider[] = [];
  function place(node: ThreadLayout, bounds: Box) {
    if (node.kind === "pane") {
      panes.push({ pane: node, bounds });
      return;
    }
    const { axis, first, second } = node;
    const length = axis === "x" ? bounds.width : bounds.height;
    const start = minimumSize(first, axis);
    const end = minimumSize(second, axis);
    // Shrinking the window can leave too little room even at the minimum sizes.
    const min = Math.min(start, (length * start) / (start + end));
    const max = Math.max(min, length - end);
    const offset = Math.max(min, Math.min(max, Math.round(length * node.ratio)));
    dividers.push({ id: node.id, axis, bounds, offset, min, max });
    if (axis === "x") {
      place(first, { ...bounds, width: offset });
      place(second, { ...bounds, left: bounds.left + offset, width: length - offset });
    } else {
      place(first, { ...bounds, height: offset });
      place(second, { ...bounds, top: bounds.top + offset, height: length - offset });
    }
  }
  place(layout, { left: 0, top: 0, width: size.width, height: size.height });
  return { panes, dividers, fits: panes.every(({ bounds }) => fitsPane(bounds)) };
}

export function nextPaneId(layout: ThreadLayout): number {
  if (layout.kind === "pane") return layout.id + 1;
  return Math.max(layout.id + 1, nextPaneId(layout.first), nextPaneId(layout.second));
}

export function canFitThreadPanes(count: number, size: Pick<Box, "width" | "height">) {
  return (
    count <= Math.floor(size.width / PANE_MIN_WIDTH) * Math.floor(size.height / PANE_MIN_HEIGHT)
  );
}

export function layoutThreadSelection(
  targets: readonly ThreadRouteTarget[],
  size: Pick<Box, "width" | "height">,
): ThreadLayout | null {
  return layoutThreadGrid(
    targets.map((target, id) => ({ kind: "pane", id, target })),
    size,
  );
}

/** Keep pane ids when an existing group needs a different grid to fit. */
export function layoutThreadGrid(
  members: readonly ThreadPane[],
  size: Pick<Box, "width" | "height">,
): ThreadLayout | null {
  const count = members.length;
  if (count < 2 || !canFitThreadPanes(count, size)) return null;
  const columns = Math.floor(size.width / PANE_MIN_WIDTH);
  const rows = Math.floor(size.height / PANE_MIN_HEIGHT);
  const width = Math.min(columns, Math.max(Math.ceil(Math.sqrt(count)), Math.ceil(count / rows)));
  const panes = [...members];
  let divider = Math.max(...panes.map((pane) => pane.id)) + 1;
  function divide(nodes: ThreadLayout[], axis: Split["axis"]): ThreadLayout {
    if (nodes.length === 1) return nodes[0]!;
    const pivot = Math.ceil(nodes.length / 2);
    return {
      kind: "split",
      axis,
      id: divider++,
      ratio: pivot / nodes.length,
      first: divide(nodes.slice(0, pivot), axis),
      second: divide(nodes.slice(pivot), axis),
    };
  }
  if (count === 3 && width === 2) {
    return divide([panes[0]!, divide(panes.slice(1), "y")], "x");
  }
  const height = Math.ceil(count / width);
  const bands: ThreadLayout[] = [];
  for (let i = 0; i < height; i++) {
    bands.push(divide(panes.splice(0, Math.ceil(panes.length / (height - i))), "x"));
  }
  return divide(bands, "y");
}
