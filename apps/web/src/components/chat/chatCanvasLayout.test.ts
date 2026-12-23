import { describe, expect, it } from "vite-plus/test";
import { resolveChatCanvasLayout, type ChatCanvasPreview } from "./chatCanvasLayout";
import { resizePreviewMiniPlayer } from "../preview/previewMiniPlayerLayout";
import {
  resolveThreadDetailsCardDensity,
  resolveThreadDetailsCardLayout,
} from "./threadDetailsCardLayout";

const preview: ChatCanvasPreview = {
  key: "browser:one",
  width: 320,
  position: null,
  source: { width: 1600, height: 1000 },
};
const resolve = (width: number, player: ChatCanvasPreview | null = preview, height = 900) =>
  resolveChatCanvasLayout({ container: { width, height }, preview: player, composerHeight: 180 });
const expectClear = (result: ReturnType<typeof resolve>) => {
  const frame = result.frame!;
  const chat = result.chat;
  expect(frame.x + frame.width <= chat.left - 12 || frame.x >= chat.left + chat.width + 12).toBe(
    true,
  );
};

describe("chat canvas layout", () => {
  it("does not enlarge the preview when its right edge is dragged inward", () => {
    for (const height of [300, 400, 600, 900]) {
      for (const x of [12, 200, 500, 700]) {
        const start = resolve(1000, { ...preview, position: { x, y: 500 } }, height).frame!;
        const resized = resizePreviewMiniPlayer({
          start,
          direction: "east",
          delta: { x: -30, y: 0 },
          source: preview.source,
          container: { width: 1000, height },
        });
        expect(resized.width, JSON.stringify({ height, x, start, resized })).toBeLessThanOrEqual(
          start.width,
        );
        const rendered = resolve(
          1000,
          {
            ...preview,
            width: resized.width,
            position: resized,
            lastInteraction: "resize",
          },
          height,
        ).frame!;
        expect(
          rendered.width,
          JSON.stringify({ height, x, start, resized, rendered }),
        ).toBeLessThanOrEqual(start.width);
        expect(rendered.x).toBe(start.x);
        expect(rendered.y, JSON.stringify({ height, x, start, resized, rendered })).toBe(start.y);
        expect(
          resolve(1000, {
            ...preview,
            width: resized.width,
            position: resized,
            lastInteraction: "resize",
          }).frame!.width,
        ).toBe(resized.width);
      }
    }
  });
  it("lifts a growing preview above the composer without snapping at the chat boundary", () => {
    let previous: ReturnType<typeof resolve> | undefined;
    for (let width = 480; width <= 1100; width++) {
      const result = resolve(1344, {
        ...preview,
        width,
        lastInteraction: "resize",
        position: { x: 1332 - width, y: 888 - Math.round(width / 1.6) },
      });
      const frame = result.frame!;
      if (frame.x < result.chat.left + result.chat.width + 12) {
        expect(frame.y + frame.height).toBeLessThanOrEqual(708);
      }
      expect(result.chat.left).toBeLessThanOrEqual(288);
      expect(result.chat.width).toBeGreaterThanOrEqual(640);
      if (previous) {
        expect(Math.abs(frame.y - previous.frame!.y)).toBeLessThanOrEqual(3);
        expect(Math.abs(frame.width - previous.frame!.width)).toBeLessThanOrEqual(2);
        expect(Math.abs(result.chat.width - previous.chat.width)).toBeLessThanOrEqual(1);
      }
      previous = result;
    }
    expect(previous!.overlapsChat).toBe(true);
    expect(previous!.frame!.width).toBe(1100);
  });
  it.each([900, 1000, 1004])("allows dragging across a %spx chat canvas", (width) => {
    const start = resolve(width, { ...preview, position: { x: width - 332, y: 200 } }).frame!;
    const moved = resolve(width, {
      ...preview,
      position: { x: start.x - 300, y: start.y },
      lastInteraction: "drag",
    });
    expect(moved.frame).toEqual({ ...start, x: start.x - 300 });
    const returned = resolve(width, {
      ...preview,
      position: { x: start.x, y: start.y },
      lastInteraction: "drag",
    });
    expect(returned.frame).toEqual(start);
  });
  // A 1280x800 window with a 256px sidebar leaves a 1024px canvas.
  const dropped = (
    width: number,
    position: { x: number; y: number },
    options: { width?: number; lastInteraction?: "drag" | "resize"; findBar?: boolean } = {},
  ) =>
    resolveChatCanvasLayout({
      container: { width, height: 800 },
      maxChatWidth: 736,
      composerHeight: 140,
      findBar: options.findBar ? { left: width - 292, right: width - 12, bottom: 48 } : null,
      preview: {
        ...preview,
        width: options.width ?? null,
        source: { width: 256, height: 320 },
        position,
        lastInteraction: options.lastInteraction ?? "drag",
      },
    });
  it.each([900, 1024, 1344, 1800, 2304])(
    "follows a drag from edge to edge of a %spx canvas without jolting chat",
    (width) => {
      for (const y of [316, 468]) {
        let previous: ReturnType<typeof dropped> | undefined;
        for (let x = width - 268; x >= 12; x--) {
          const result = dropped(width, { x, y });
          const chat = result.chat;
          const aboveComposer = x < chat.left + chat.width + 12 && x + 256 + 12 > chat.left;
          expect(result.frame, `x=${x}`).toEqual({
            x,
            y: aboveComposer ? Math.min(y, 328) : y,
            width: 256,
            height: 320,
          });
          expect(result.overlapsChat).toBe(aboveComposer);
          expect(chat.width).toBeGreaterThanOrEqual(640);
          if (previous) {
            expect(Math.abs(chat.left - previous.chat.left), `x=${x}`).toBeLessThanOrEqual(1);
            expect(Math.abs(chat.width - previous.chat.width), `x=${x}`).toBeLessThanOrEqual(1);
          }
          previous = result;
        }
        const resting = resolveChatCanvasLayout({
          container: { width, height: 800 },
          maxChatWidth: 736,
          preview: null,
        }).chat;
        expect(previous!.chat).toEqual(resting);
      }
    },
  );
  it("keeps chat clear of a player on the right while a readable lane fits beside it", () => {
    for (const x of [1076, 900, 756, 700]) expectClear(dropped(1344, { x, y: 316 }));
  });
  it("keeps the layout when a resize starts or ends where a drag left the player", () => {
    for (const [width, x, playerWidth] of [
      [1024, 452, 256],
      [1344, 300, 256],
      [1344, 632, 700],
      [1800, 100, 256],
      [1800, 730, 256],
    ] as const) {
      const at = (lastInteraction: "drag" | "resize") =>
        dropped(width, { x, y: 12 }, { width: playerWidth, lastInteraction });
      expect(at("resize"), `${width}:${x}`).toEqual(at("drag"));
    }
  });
  it("fits a saved position to a narrower canvas and restores it on a wider one", () => {
    const saved = { x: 1200, y: 468 };
    const wide = dropped(1800, saved);
    expect(wide.frame).toMatchObject(saved);
    expect(dropped(1024, saved).frame).toMatchObject({ x: 756, y: 468 });
    expect(dropped(900, saved).frame).toMatchObject({ x: 632, y: 328 });
    expect(dropped(1800, saved)).toEqual(wide);
    for (const width of [900, 1024, 1344, 1800]) {
      expect(dropped(width, { x: 300, y: 200 }).frame).toMatchObject({ x: 300, y: 200 });
    }
  });
  it("keeps a player dragged over chat below the open find bar", () => {
    const { frame } = dropped(1024, { x: 600, y: 12 }, { findBar: true });
    expect(frame).toMatchObject({ x: 600, y: 60 });
    // Too tall for the space between the find bar and the composer at its chosen size.
    const tall = dropped(600, { x: 12, y: 12 }, { width: 560, findBar: true }).frame!;
    expect(tall.y).toBe(60);
    expect(tall.y + tall.height).toBe(648);
  });
  it.each([
    { width: 256, height: 320 },
    { width: 320, height: 200 },
  ])("folds the card where avoiding it would shove a $width px player over chat", (size) => {
    const right = 1012 - size.width;
    const place = (x: number, y: number) =>
      resolveChatCanvasLayout({
        container: { width: 1024, height: 800 },
        maxChatWidth: 736,
        composerHeight: 140,
        detailsCard: { left: 732, right: 1012, bottom: 339 },
        preview: {
          ...preview,
          width: null,
          source: size,
          position: { x, y },
          lastInteraction: "drag",
        },
      });
    for (const y of [12, 200]) {
      for (let x = right; x >= 12; x--) {
        const result = place(x, y);
        expect(result.frame).toEqual({ x, y, ...size });
        expect(result.overlapsDetailsCard).toBe(x + size.width > 732);
      }
    }
    for (let y = 788 - size.height; y >= 12; y--) {
      const result = place(right, y);
      const lowest = result.overlapsChat ? 648 - size.height : y;
      expect(result.frame).toEqual({ x: right, y: Math.min(y, lowest), ...size });
    }
  });
  it("keeps a dragged player above the composer when no readable lane fits beside it", () => {
    const result = resolve(1000, { ...preview, position: { x: 12, y: 700 } });
    expect(result.chat).toEqual(resolve(1000, null).chat);
    expect(result.frame!.x).toBe(12);
    expect(result.frame!.y + result.frame!.height).toBeLessThanOrEqual(708);

    // Remembered from a wider canvas.
    const offscreen = resolve(1000, { ...preview, position: { x: 1500, y: 850 } }).frame!;
    expect(offscreen.x + offscreen.width).toBe(988);
    expect(offscreen.y + offscreen.height).toBeLessThanOrEqual(708);
  });
  it("restores the preferred width when the container grows again", () => {
    const player = { ...preview, width: 480 };
    expect(resolve(1200, player).chat.width).toBeLessThan(768);
    expect(resolve(1800, player).chat.width).toBe(768);
    expect(player.width).toBe(480);
  });
  it("constrains a dragged preview below the full top-right card instead of folding it", () => {
    const result = resolveChatCanvasLayout({
      container: { width: 1584, height: 988 },
      maxChatWidth: 736,
      composerHeight: 180,
      detailsCard: { left: 1260, right: 1572, bottom: 339 },
      preview: {
        ...preview,
        width: 240,
        source: { width: 240, height: 365 },
        position: { x: 1260, y: 240 },
      },
    });
    expect(result.frame).toEqual({ x: 1260, y: 351, width: 240, height: 365 });
    expect(result.overlapsDetailsCard).toBe(false);
    expect(result.chat).toEqual({ left: 424, width: 736, insetStart: 0, insetEnd: 0 });
  });
  it("moves the chat left only as far as a details card it would crowd requires", () => {
    const { chat } = resolveChatCanvasLayout({
      container: { width: 1344, height: 988 },
      maxChatWidth: 736,
      detailsCard: { left: 1052, right: 1332, bottom: 339 },
      preview: null,
    });
    expect(chat).toMatchObject({ left: 1052 - 32 - 736, width: 736 });
  });
  it("keeps the chat canvas-centered when it clears the details card", () => {
    const result = resolveChatCanvasLayout({
      container: { width: 2200, height: 988 },
      maxChatWidth: 736,
      detailsCard: { left: 1876, right: 2188, bottom: 339 },
      preview: null,
    });
    expect(result.chat.left).toBe((2200 - 736) / 2);
  });
  it("moves the chat smoothly as a window with a details card grows", () => {
    const leftAt = (width: number) =>
      resolveChatCanvasLayout({
        container: { width, height: 988 },
        maxChatWidth: 736,
        detailsCard: { left: width - 292, right: width - 12, bottom: 339 },
        preview: null,
      }).chat.left;
    for (let width = 1300; width < 1800; width += 1) {
      expect(Math.abs(leftAt(width + 1) - leftAt(width))).toBeLessThanOrEqual(1);
    }
  });
  it("keeps a dragged or resized preview below the open find bar", () => {
    const findBar = { left: 1292, right: 1572, bottom: 48 };
    const layout = (lastInteraction: "drag" | "resize") =>
      resolveChatCanvasLayout({
        container: { width: 1584, height: 988 },
        maxChatWidth: 736,
        composerHeight: 180,
        findBar,
        preview: {
          ...preview,
          width: 240,
          source: { width: 240, height: 365 },
          position: { x: 1332, y: 12 },
          lastInteraction,
        },
      });
    for (const lastInteraction of ["drag", "resize"] as const) {
      const result = layout(lastInteraction);
      expect(result.frame).toEqual({ x: 1332, y: 60, width: 240, height: 365 });
      expect(result.overlapsDetailsCard).toBe(false);
      expect(result.chat).toEqual({ left: 424, width: 736, insetStart: 0, insetEnd: 0 });
    }
  });
  it("uses space beside the full card if a tall preview cannot fit below it", () => {
    const result = resolveChatCanvasLayout({
      container: { width: 1584, height: 988 },
      maxChatWidth: 736,
      composerHeight: 180,
      detailsCard: { left: 1260, right: 1572, bottom: 339 },
      preview: {
        ...preview,
        width: 240,
        source: { width: 240, height: 700 },
        position: { x: 1260, y: 100 },
      },
    });
    expect(result.frame).toEqual({ x: 1008, y: 100, width: 240, height: 700 });
    expect(result.overlapsDetailsCard).toBe(false);
    expectClear(result);
  });
  it("keeps a large player when clearing the full card would leave no readable chat", () => {
    const container = { width: 1584, height: 988 };
    const source = { width: 1000, height: 1523 };
    const layout = (width: number) => {
      const resized = resizePreviewMiniPlayer({
        start: { x: 1332, y: 610, width: 240, height: 366 },
        direction: "northwest",
        delta: { x: 240 - width, y: ((240 - width) * source.height) / source.width },
        container,
        source,
      });
      return resolveChatCanvasLayout({
        container,
        maxChatWidth: 736,
        composerHeight: 206,
        detailsCard: { left: 1260, right: 1572, bottom: 339 },
        preview: { ...preview, width: resized.width, position: resized, source },
      });
    };
    const shifted = layout(460);
    expect(shifted.frame!.width).toBe(460);
    expect(shifted.chat.left).toBeLessThan(424);
    expect(shifted.overlapsDetailsCard).toBe(false);
    expectClear(shifted);

    const narrowed = layout(532);
    expect(narrowed.frame!.width).toBe(532);
    expect(narrowed.chat.width).toBe(656);
    expect(narrowed.overlapsDetailsCard).toBe(false);
    expectClear(narrowed);

    const grown = layout(600);
    expect(grown.frame!.width).toBe(600);
    expect(grown.overlapsDetailsCard).toBe(true);
    expect(grown.overlapsChat).toBe(false);
    expectClear(grown);
    expect(layout(532)).toEqual(narrowed);
  });
  it.each(["west", "north"] as const)(
    "folds the card before moving a %s resize beside it",
    (direction) => {
      const container = { width: 1584, height: 988 };
      const source = { width: 1000, height: 1523 };
      const layout = (width: number) => {
        const resized = resizePreviewMiniPlayer({
          start: { x: 1332, y: 611, width: 240, height: 365 },
          direction,
          delta: { x: 240 - width, y: ((240 - width) * source.height) / source.width },
          container,
          source,
        });
        return resolveChatCanvasLayout({
          container,
          maxChatWidth: 736,
          composerHeight: 206,
          detailsCard: { left: 1260, right: 1572, bottom: 339 },
          preview: {
            ...preview,
            width: resized.width,
            position: resized,
            source,
            lastInteraction: "resize",
          },
        });
      };
      const density = (result: ReturnType<typeof layout>) => {
        const card = resolveThreadDetailsCardLayout({
          container,
          lane: { padding: 48, minChatWidth: 640 },
          frame: result.frame,
          overlapsDetailsCard: result.overlapsDetailsCard,
        });
        return card
          ? resolveThreadDetailsCardDensity(card.height, { full: 327, compact: 182 })
          : "hidden";
      };
      expect(density(layout(400))).toBe("full");
      const compact = layout(460);
      expect(compact.frame!.x + compact.frame!.width).toBe(1572);
      expect(compact.frame!.width).toBe(460);
      expect(compact.chat.left).toBe(364);
      expect(compact.overlapsDetailsCard).toBe(true);
      expect(density(compact)).toBe("compact");
      expectClear(compact);
      expect(density(layout(500))).toBe("compact");
      expect(density(layout(520))).toBe("essential");
      expect(density(layout(540))).toBe("hidden");
      expect(layout(600).frame!.width).toBe(600);
      expect(layout(460)).toEqual(compact);
      expect(density(layout(400))).toBe("full");
    },
  );
  it("folds the card under a preview too wide to avoid it and keeps the composer clear", () => {
    const result = resolveChatCanvasLayout({
      container: { width: 1584, height: 988 },
      maxChatWidth: 736,
      composerHeight: 180,
      detailsCard: { left: 1260, right: 1572, bottom: 600 },
      preview: {
        ...preview,
        width: 1300,
        source: { width: 1300, height: 400 },
        position: { x: 12, y: 12 },
      },
    });
    expect(result.overlapsDetailsCard).toBe(true);
    expect(result.overlapsChat).toBe(true);
    expect(result.frame).toEqual({ x: 12, y: 12, width: 1300, height: 400 });
  });
});

describe("workspace card beside chat", () => {
  const withCard = (width: number, player: ChatCanvasPreview | null = null, maxChatWidth = 736) =>
    resolveChatCanvasLayout({
      container: { width, height: 900 },
      maxChatWidth,
      composerHeight: 180,
      detailsCard: { left: width - 292, right: width - 12, bottom: 400 },
      preview: player,
    });
  it("keeps chat centered while the card fits beside it", () => {
    expect(withCard(1500).chat).toEqual({ left: 382, width: 736, insetStart: 0, insetEnd: 0 });
  });
  it("narrows chat only after it reaches the left padding", () => {
    expect(withCard(1108).chat).toMatchObject({ left: 48, width: 736 });
    expect(withCard(1028).chat).toEqual({ left: 48, width: 656, insetStart: 0, insetEnd: 276 });
    expect(withCard(1012).chat).toMatchObject({ left: 48, width: 640 });
  });
  it("reserves the marker gutter across widths where the details card fits", () => {
    for (let width = 1012; width <= 1440; width++) {
      const container = { width, height: 900 };
      const card = resolveThreadDetailsCardLayout({
        container,
        lane: { padding: 48, minChatWidth: 640 },
        frame: null,
      })!;
      const chat = withCard(width).chat;
      expect(chat.left).toBeGreaterThanOrEqual(48);
      expect(chat.width).toBeGreaterThanOrEqual(640);
      expect(card.x - chat.left - chat.width).toBeGreaterThanOrEqual(32);
    }
  });
  it("stays out of a panel animation that ends or starts too narrow for it", () => {
    const place = (width: number, narrowestWidth: number) =>
      resolveThreadDetailsCardLayout({
        container: { width, height: 900 },
        narrowestWidth,
        lane: { padding: 48, minChatWidth: 640 },
        frame: null,
      });
    expect(place(1344, 1344)).toMatchObject({ x: 1052 });
    expect(place(1344, 804)).toBeNull();
    expect(place(1344, 1124)).toMatchObject({ x: 1052 });
    // A window resize mid-animation leaves the sampled ends wider than the canvas.
    expect(place(900, 1344)).toBeNull();
  });
});
