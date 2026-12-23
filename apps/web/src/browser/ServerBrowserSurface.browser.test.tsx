import "~/index.css";
import { EnvironmentId } from "@t3tools/contracts";
import type {
  PreviewStreamControl,
  PreviewStreamEvents,
  PreviewStreamInput,
} from "@t3tools/client-runtime/preview/server-browser-stream";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { act, fakeTimers, render } from "../../test/render";

const mocks = vi.hoisted(() => ({
  createClient: vi.fn<(target: unknown, handlers: PreviewStreamEvents) => unknown>(),
  sent: [] as PreviewStreamInput[],
  arrivals: [] as Array<{ sequence: number; drawn: boolean }>,
  access: { url: "ws://preview.test", token: "test" },
  painted: null as (() => void) | null,
}));

vi.mock(import("@t3tools/client-runtime/preview/server-browser-stream"), async (original) => ({
  ...(await original()),
  createPreviewStreamClient: mocks.createClient as never,
  createPreviewFramePainter: (_canvas, onPainted) => {
    mocks.painted = onPainted ?? null;
    return { paint: () => undefined, stop: () => undefined };
  },
}));

vi.mock(import("~/state/previewStream"), async (original) => ({
  ...(await original()),
  usePreviewStreamAccess: () => mocks.access as never,
}));

import { ServerBrowserSurface } from "./ServerBrowserSurface";

function setup() {
  mocks.sent.length = 0;
  mocks.arrivals.length = 0;
  mocks.painted = null;
  mocks.createClient.mockReset().mockImplementation(() => ({
    send: (input: PreviewStreamInput) => mocks.sent.push(input),
    pointerArrived: (sequence: number, drawn: boolean) => mocks.arrivals.push({ sequence, drawn }),
    stop: () => undefined,
  }));
}

async function renderSurface(controller: PreviewStreamControl["controller"]) {
  const container = document.createElement("div");
  container.style.cssText = "width: 400px; height: 300px; display: flex;";
  await using stack = new AsyncDisposableStack();
  const screen = stack.use(
    await render(
      <ServerBrowserSurface
        environmentId={EnvironmentId.make("environment-copy")}
        threadId="thread-copy"
        tabId="tab-copy"
        visible
        followSize={false}
        className="flex-1"
      />,
      { container },
    ),
  );
  await vi.waitFor(() => expect(mocks.createClient).toHaveBeenCalled());
  const handlers = mocks.createClient.mock.calls.at(-1)![1];
  await act(() =>
    handlers.onControl?.({ canOperate: true, controller, generation: 1, dialog: null }),
  );
  mocks.sent.length = 0;
  const input = container.querySelector("textarea")!;
  const canvas = container.querySelector("canvas")!;
  stack.move();
  return { screen, input, canvas, handlers };
}

const keys = () => mocks.sent.filter((input) => input.type === "key");

describe("ServerBrowserSurface clipboard commands", () => {
  it("sends a native Copy or Cut menu command to the page once", async () => {
    setup();
    const { screen, input, canvas } = await renderSurface("you");
    await using _screen = screen;
    // Chromium runs a script Copy or Cut only during a user gesture, as a menu click is.
    await userEvent.click(canvas);
    input.focus();
    mocks.sent.length = 0;

    // Like Electron's webContents.copy(): the browser's Copy command, with no key.
    expect(document.execCommand("copy")).toBe(true);
    expect(keys()).toEqual([
      { type: "key", action: "down", key: "c", code: "KeyC", keyCode: 67, modifiers: 2 },
      { type: "key", action: "up", key: "c", code: "KeyC", keyCode: 67, modifiers: 2 },
    ]);

    mocks.sent.length = 0;
    expect(document.execCommand("cut")).toBe(true);
    expect(input.value).toBe("\u200b");
    expect(keys()).toEqual([
      { type: "key", action: "down", key: "x", code: "KeyX", keyCode: 88, modifiers: 2 },
      { type: "key", action: "up", key: "x", code: "KeyX", keyCode: 88, modifiers: 2 },
    ]);
  });

  it("sends a keyboard Copy or Cut once and leaves menu Copy working after any shortcut", async () => {
    setup();
    const { screen, input, canvas } = await renderSurface("you");
    await using _screen = screen;
    await userEvent.click(canvas);
    input.focus();
    const prevented: boolean[] = [];
    const onKeyDown = (event: KeyboardEvent) => {
      if (/^[cx]$/i.test(event.key)) prevented.push(event.defaultPrevented);
    };
    window.addEventListener("keydown", onKeyDown);
    using _listener = { [Symbol.dispose]: () => window.removeEventListener("keydown", onKeyDown) };

    // An unprevented copy or cut key also makes the browser fire copy or cut: here Chromium's
    // Ctrl key binding, on macOS Electron's menu after the Meta keyup.
    for (const [shortcut, cancels] of [
      ["{Control>}x{/Control}", true],
      ["{Control>}c{/Control}", true],
      ["{Meta>}{x>}{/Meta}{/x}", true],
      ["{Control>}{Shift>}c{/Shift}{/Control}", false],
      ["{Control>}{Alt>}x{/Alt}{/Control}", false],
    ] as const) {
      mocks.sent.length = 0;
      prevented.length = 0;
      await userEvent.keyboard(shortcut);
      expect(prevented, shortcut).toEqual([cancels]);
      expect(keys().filter((key) => /^[cx]$/i.test(key.key)).length, shortcut).toBe(2);
      expect(input.value).toBe("\u200b");

      mocks.sent.length = 0;
      expect(document.execCommand("copy")).toBe(true);
      expect(keys(), shortcut).toEqual([
        { type: "key", action: "down", key: "c", code: "KeyC", keyCode: 67, modifiers: 2 },
        { type: "key", action: "up", key: "c", code: "KeyC", keyCode: 67, modifiers: 2 },
      ]);
    }
  });

  it("sends nothing when another viewer controls the page", async () => {
    setup();
    const { screen, input } = await renderSurface("another-viewer");
    await using _screen = screen;

    expect(
      input.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, cancelable: true })),
    ).toBe(false);
    expect(
      input.dispatchEvent(new ClipboardEvent("cut", { bubbles: true, cancelable: true })),
    ).toBe(false);
    expect(mocks.sent).toEqual([]);
  });
});

const mouseUp = (canvas: HTMLCanvasElement, button: number) => {
  const event = new MouseEvent("mouseup", { button, bubbles: true, cancelable: true });
  canvas.dispatchEvent(event);
  return event;
};

describe("ServerBrowserSurface history", () => {
  it("routes mouse thumb buttons to the preview's history instead of the app", async () => {
    setup();
    const { screen, input } = await renderSurface("you");
    await using _screen = screen;
    const canvas = input.closest("[data-server-browser-surface]")!.querySelector("canvas")!;

    expect(mouseUp(canvas, 3).defaultPrevented).toBe(true);
    expect(mouseUp(canvas, 4).defaultPrevented).toBe(true);
    expect(mocks.sent).toEqual([
      { type: "history", delta: -1 },
      { type: "history", delta: 1 },
    ]);
  });

  it("leaves other mouse buttons alone", async () => {
    setup();
    const { screen, input } = await renderSurface("you");
    await using _screen = screen;
    const canvas = input.closest("[data-server-browser-surface]")!.querySelector("canvas")!;

    expect(mouseUp(canvas, 0).defaultPrevented).toBe(false);
    expect(mocks.sent).toEqual([]);
  });

  it("does not forward thumb-button presses to the page", async () => {
    setup();
    const { screen, input } = await renderSurface("you");
    await using _screen = screen;
    const canvas = input.closest("[data-server-browser-surface]")!.querySelector("canvas")!;
    canvas.width = 400;
    canvas.height = 300;
    // Synthetic pointers have no active pointer id to capture.
    canvas.setPointerCapture = () => undefined;
    const handlers = mocks.createClient.mock.calls.at(-1)![1];
    await act(() => {
      mocks.painted?.();
      handlers.onViewport({ width: 400, height: 300 });
    });
    const { left, top, width, height } = canvas.getBoundingClientRect();
    const press = (type: "pointerdown" | "pointerup", button: number) =>
      canvas.dispatchEvent(
        new PointerEvent(type, {
          button,
          buttons: type === "pointerdown" ? 1 << button : 0,
          clientX: left + width / 2,
          clientY: top + height / 2,
          pointerType: "mouse",
          bubbles: true,
        }),
      );
    const mouseInputs = () => mocks.sent.filter((input) => input.type === "mouse");

    for (const button of [3, 4]) {
      press("pointerdown", button);
      press("pointerup", button);
    }
    expect(mouseInputs()).toEqual([]);

    press("pointerdown", 0);
    expect(mouseInputs()).not.toEqual([]);
  });
});

describe("ServerBrowserSurface frames", () => {
  it("reports a connected stream that never delivers a frame until one arrives", async () => {
    setup();
    const onNoFrames = vi.fn();
    const container = document.createElement("div");
    container.style.cssText = "width: 400px; height: 300px; display: flex;";
    await using _screen = await render(
      <ServerBrowserSurface
        environmentId={EnvironmentId.make("environment-frames")}
        threadId="thread-frames"
        tabId="tab-frames"
        visible
        followSize={false}
        onNoFrames={onNoFrames}
        className="flex-1"
      />,
      { container },
    );
    await vi.waitFor(() => expect(mocks.createClient).toHaveBeenCalled());
    using _timers = fakeTimers();
    const handlers = mocks.createClient.mock.calls.at(-1)![1];
    await act(() => handlers.onConnectedChange(true));
    await act(() => vi.advanceTimersByTime(9_999));
    expect(onNoFrames).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')).toBeNull();

    await act(() => vi.advanceTimersByTime(1));
    expect(onNoFrames).toHaveBeenCalledOnce();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("not drawing it");

    await act(() => mocks.painted?.());
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });
});

describe("ServerBrowserSurface agent cursor", () => {
  const PAGE = { width: 800, height: 600 };

  async function renderWatched() {
    setup();
    const surface = await renderSurface("agent");
    const { handlers, canvas } = surface;
    await act(() => {
      handlers.onViewport(PAGE);
      mocks.painted?.();
    });
    const cursor = document.querySelector<HTMLElement>("[data-agent-browser-cursor]")!;
    const label = cursor.lastElementChild!;
    return {
      ...surface,
      cursor,
      label,
      point: (phase: "move" | "click" | "hide", x: number, y: number, sequence: number) =>
        handlers.onPointer?.({ phase, x, y, sequence, action: "click" }),
      shown: () => cursor.style.opacity === "1",
      arrived: (sequence: number) =>
        vi.waitFor(() => expect(mocks.arrivals).toContainEqual({ sequence, drawn: true })),
      /** Where the page point is on screen, letterboxed in the canvas. */
      onScreen: (x: number, y: number) => {
        const box = canvas.getBoundingClientRect();
        const scale = Math.min(box.width / PAGE.width, box.height / PAGE.height);
        return {
          x: box.x + (box.width - PAGE.width * scale) / 2 + x * scale,
          y: box.y + (box.height - PAGE.height * scale) / 2 + y * scale,
        };
      },
    };
  }

  it("answers once it is over the point, then stays until the turn ends", async () => {
    const { screen, cursor, label, point, shown, arrived, onScreen } = await renderWatched();
    await using _screen = screen;
    expect(shown()).toBe(false);
    point("move", 400, 300, 7);
    await arrived(7);
    const target = onScreen(400, 300);
    expect(cursor.getBoundingClientRect().x).toBeCloseTo(target.x, 0);
    expect(cursor.getBoundingClientRect().y).toBeCloseTo(target.y, 0);
    expect(label.textContent).toBe("Click");
    point("click", 400, 300, 8);
    expect(mocks.arrivals).toEqual([{ sequence: 7, drawn: true }]);
    expect(shown()).toBe(true);
    point("hide", 400, 300, 9);
    expect(shown()).toBe(false);
  });

  it("names each action it knows, and shows a newer server's action without a label", async () => {
    const { screen, label, handlers } = await renderWatched();
    await using _screen = screen;
    const labels = Object.entries({
      click: "Click",
      type: "Type",
      scroll: "Scroll",
      hover: "Hover",
      drag: "Drag",
      select: "Select",
      upload: "Upload",
      press: "Press key",
      navigate: "Open page",
      levitate: "",
    }).map(([action, expected], sequence) => {
      handlers.onPointer?.({ phase: "move", x: 400, y: 300, sequence, action });
      return { action, expected, label: label.textContent, visible: label.clientWidth > 0 };
    });
    for (const { action, expected, ...drawn } of labels)
      expect(drawn, action).toEqual({ label: expected, visible: expected !== "" });
  });

  it("keeps the label inside the panel at its right and bottom edges", async () => {
    const { screen, cursor, label, canvas, point, arrived } = await renderWatched();
    await using _screen = screen;
    const places = [];
    for (const [sequence, x, y] of [
      [1, 100, 100],
      [2, 800, 100],
      [3, 100, 600],
      [4, 800, 600],
    ] as const) {
      point("move", x, y, sequence);
      await arrived(sequence);
      const tip = cursor.getBoundingClientRect();
      const box = label.getBoundingClientRect();
      const panel = canvas.getBoundingClientRect();
      places.push([box.right < tip.x ? "left" : "right", box.bottom < tip.y ? "above" : "below"]);
      expect(box.right).toBeLessThanOrEqual(panel.right);
      expect(box.bottom).toBeLessThanOrEqual(panel.bottom);
    }
    expect(places).toEqual([
      ["right", "below"],
      ["left", "below"],
      ["right", "above"],
      ["left", "above"],
    ]);
  });

  it.each(["you", "another-viewer"] as const)(
    "hides when control goes to %s",
    async (controller) => {
      const { screen, handlers, point, shown, arrived } = await renderWatched();
      await using _screen = screen;
      point("move", 400, 300, 1);
      await arrived(1);
      await act(() =>
        handlers.onControl?.({ canOperate: true, controller, generation: 2, dialog: null }),
      );
      expect(shown()).toBe(false);
    },
  );

  it("tells the server not to wait while no page is on screen", async () => {
    setup();
    const { screen, handlers } = await renderSurface("agent");
    await using _screen = screen;
    handlers.onPointer?.({ phase: "move", x: 10, y: 10, sequence: 4, action: "click" });
    expect(mocks.arrivals).toEqual([{ sequence: 4, drawn: false }]);
  });

  it("neither labels nor answers an older server, and hides once its agent goes quiet", async () => {
    const { screen, label, handlers, shown } = await renderWatched();
    await using _screen = screen;
    using _clock = fakeTimers();
    handlers.onPointer?.({ phase: "move", x: 400, y: 300, sequence: 1 });
    expect(shown()).toBe(true);
    expect(label.textContent).toBe("");
    vi.advanceTimersByTime(2_000);
    expect(shown()).toBe(false);
    expect(mocks.arrivals).toEqual([]);
  });
});
