import { describe, expect, it } from "vite-plus/test";

import {
  clampThreadSidebarWidth,
  messengerRailWidth,
  resolveThreadSidebarDefaultWidth,
  resolveThreadSidebarMaximumWidth,
  resolveThreadSidebarMinimumWidth,
} from "./threadSidebarWidth";

function renderedWidth(
  storedWidth: number | null,
  viewportWidth: number,
  header = { controls: 0, full: 0 },
): number {
  const minimumWidth = resolveThreadSidebarMinimumWidth(header.controls);
  return clampThreadSidebarWidth(
    storedWidth ?? resolveThreadSidebarDefaultWidth(header.full),
    minimumWidth,
    resolveThreadSidebarMaximumWidth(viewportWidth, minimumWidth),
  );
}

describe("thread sidebar width", () => {
  it.each([
    [648, 214],
    [800, 214],
    [900, 226],
    [1160, 259.84],
    [1550, 296],
  ])("fits a messenger rail beside a %ipx workspace", (viewport, expected) => {
    const { preferred, minimum, maximum } = messengerRailWidth(viewport);
    expect(clampThreadSidebarWidth(preferred, minimum, maximum)).toBeCloseTo(expected, 4);
  });

  it("restores the stored width when the viewport widens after a narrow startup", () => {
    expect(renderedWidth(350, 840)).toBe(200);
    expect(renderedWidth(350, 1638)).toBe(350);
  });

  it("restores the default width when the viewport widens after a narrow startup", () => {
    expect(renderedWidth(null, 840)).toBe(200);
    expect(renderedWidth(null, 1638)).toBe(278);
  });

  it("keeps a narrow choice, however wide the header, down to the window controls", () => {
    const macHeader = { controls: 142.5, full: 286.2 };
    expect(renderedWidth(null, 1638, macHeader)).toBe(287);
    expect(renderedWidth(160, 1638, macHeader)).toBe(160);
    expect(renderedWidth(120, 1638, macHeader)).toBe(160);
    expect(renderedWidth(160, 1638, { controls: 187.5, full: 331.4 })).toBe(188);
  });
});
