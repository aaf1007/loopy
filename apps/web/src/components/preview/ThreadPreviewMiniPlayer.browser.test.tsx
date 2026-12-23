import "~/index.css";

import { RegistryContext } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  type DeviceServiceState,
  type EnvironmentId,
  type ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import { removeLocalStorageItem } from "../../hooks/useLocalStorage";
import {
  PREVIEW_MINI_PLAYER_POSITION_KEY,
  type PreviewMiniPlayerSource,
  selectThreadPreviewMiniPlayer,
  usePreviewMiniPlayerStore,
} from "../../previewMiniPlayerStore";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { deviceEnvironment } from "../../state/device";
import { ChatCanvas } from "../chat/ChatCanvas";
import { createChatCanvasStore } from "../chat/canvasStore";
import { deviceStreamScreenAtom } from "../device/deviceStreamSession";
import { ThreadPreviewMiniPlayer, useThreadPreviewCanvasSource } from "./ThreadPreviewMiniPlayer";

vi.mock(import("../device/DeviceStreamView"), () => ({
  DeviceStreamView: (({ viewId }: { viewId: string }) => (
    <div data-testid="stream" data-view-id={viewId} className="size-full" />
  )) as never,
}));

const threadRef = scopeThreadRef("env-1" as EnvironmentId, ThreadId.make("thread-1"));
const defaultThreadRef = threadRef;
const phone: PreviewMiniPlayerSource = {
  kind: "device",
  hostId: "local",
  deviceId: "phone",
  platform: "ios",
  name: "Phone",
};

function Harness({ threadRef = defaultThreadRef }: { readonly threadRef?: ScopedThreadRef }) {
  const [store] = useState(createChatCanvasStore);
  const miniPlayer = usePreviewMiniPlayerStore((state) =>
    selectThreadPreviewMiniPlayer(state.byThreadKey, threadRef),
  );
  const preview = useThreadPreviewCanvasSource(threadRef, miniPlayer);
  return (
    <ChatCanvas store={store} threadRef={threadRef} preview={preview} composerOverlayElement={null}>
      {miniPlayer ? (
        <ThreadPreviewMiniPlayer threadRef={threadRef} miniPlayer={miniPlayer} />
      ) : null}
    </ChatCanvas>
  );
}

it("holds its frame through a source change and stops when the gesture is interrupted", async () => {
  await page.viewport(1200, 800);
  using _state = vi
    .spyOn(deviceEnvironment, "state")
    .mockReturnValue(Atom.make<AsyncResult.AsyncResult<DeviceServiceState>>(AsyncResult.initial()));
  using _store = {
    [Symbol.dispose]: () => usePreviewMiniPlayerStore.getState().removeThread(threadRef),
  };
  usePreviewMiniPlayerStore.getState().open(threadRef, phone);
  const container = document.createElement("div");
  container.style.cssText = "display:flex;position:fixed;inset:0;width:1200px;height:800px";
  await using screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <Harness />
    </RegistryContext.Provider>,
    { container },
  );
  const player = screen.container.querySelector<HTMLElement>("[data-preview-mini-player]")!;
  const handle = (direction: string) =>
    player.querySelector<HTMLElement>(`[data-preview-mini-player-resize="${direction}"]`)!;
  const rect = () => {
    const { left, top, right, bottom } = player.getBoundingClientRect();
    return { left, top, right, bottom };
  };
  const point = (target: HTMLElement, type: string, x: number, y: number, buttons: number) =>
    act(() =>
      target.dispatchEvent(
        new PointerEvent(type, {
          pointerId: 1,
          pointerType: "mouse",
          isPrimary: true,
          button: type === "pointermove" ? -1 : 0,
          buttons,
          clientX: x,
          clientY: y,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
  const viewId = screen.getByTestId("stream").element().getAttribute("data-view-id")!;
  const portrait = rect();
  const surfaceAtCenter = () => {
    const { x, y } = centerOf(player);
    return document.elementFromPoint(x, y)?.getAttribute("data-view-id");
  };
  expect(surfaceAtCenter()).toBe(viewId);

  // Held without moving while the device rotates: the frame waits for the release.
  await point(handle("northwest"), "pointerdown", portrait.left, portrait.top, 1);
  expect(surfaceAtCenter()).not.toBe(viewId);
  await act(() =>
    appAtomRegistry.set(deviceStreamScreenAtom(viewId), {
      width: 1_000,
      height: 2_000,
      orientation: "landscape_left",
    }),
  );
  expect(rect()).toEqual(portrait);

  // The release never arrived, so the next buttonless move ends the gesture where it was held.
  await point(handle("northwest"), "pointermove", portrait.left - 200, portrait.top - 200, 0);
  const landscape = rect();
  expect(surfaceAtCenter()).toBe(viewId);
  expect({ right: landscape.right, bottom: landscape.bottom }).toEqual({
    right: portrait.right,
    bottom: portrait.bottom,
  });
  expect(landscape.right - landscape.left).toBe(2 * (landscape.bottom - landscape.top));
  await point(handle("northwest"), "pointermove", portrait.left - 300, portrait.top - 300, 1);
  expect(rect()).toEqual(landscape);

  await point(handle("west"), "pointerdown", landscape.left, landscape.top + 10, 1);
  expect(surfaceAtCenter()).not.toBe(viewId);
  await act(() => window.dispatchEvent(new Event("blur")));
  expect(surfaceAtCenter()).toBe(viewId);
  await point(handle("west"), "pointermove", landscape.left - 100, landscape.top + 10, 1);
  expect(rect()).toEqual(landscape);
});

it("keeps one stream when switching between threads floating the same device", async () => {
  using _state = vi
    .spyOn(deviceEnvironment, "state")
    .mockReturnValue(Atom.make<AsyncResult.AsyncResult<DeviceServiceState>>(AsyncResult.initial()));
  const otherThreadRef = scopeThreadRef("env-1" as EnvironmentId, ThreadId.make("thread-2"));
  using _store = {
    [Symbol.dispose]: () => {
      usePreviewMiniPlayerStore.getState().removeThread(threadRef);
      usePreviewMiniPlayerStore.getState().removeThread(otherThreadRef);
    },
  };
  usePreviewMiniPlayerStore.getState().open(threadRef, phone);
  usePreviewMiniPlayerStore.getState().open(otherThreadRef, phone);
  const harness = (ref: ScopedThreadRef) => (
    <RegistryContext.Provider value={appAtomRegistry}>
      <Harness threadRef={ref} />
    </RegistryContext.Provider>
  );
  const container = document.createElement("div");
  container.style.cssText = "display:flex;position:fixed;inset:0;width:1200px;height:800px";
  await using screen = await render(harness(threadRef), { container });
  const viewId = () => screen.getByTestId("stream").element().getAttribute("data-view-id");
  const first = viewId();

  // The stream session is keyed by view, so a new view id reconnects the device.
  await screen.rerender(harness(otherThreadRef));
  expect(viewId()).toBe(first);
});

async function renderFloatingPhone(size: { readonly width: number; readonly height: number }) {
  const stack = new AsyncDisposableStack();
  stack.use(
    vi
      .spyOn(deviceEnvironment, "state")
      .mockReturnValue(
        Atom.make<AsyncResult.AsyncResult<DeviceServiceState>>(AsyncResult.initial()),
      ),
  );
  stack.defer(() => {
    usePreviewMiniPlayerStore.getState().removeThread(threadRef);
    removeLocalStorageItem(PREVIEW_MINI_PLAYER_POSITION_KEY);
  });
  await page.viewport(size.width, size.height);
  usePreviewMiniPlayerStore.getState().open(threadRef, phone);
  const container = document.createElement("div");
  container.style.cssText = `display:flex;position:fixed;inset:0;width:${size.width}px;height:${size.height}px`;
  const screen = stack.use(
    await render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <Harness />
      </RegistryContext.Provider>,
      { container },
    ),
  );
  const player = () => container.querySelector<HTMLElement>("[data-preview-mini-player]")!;
  const topLeft = () => {
    const { left, top } = player().getBoundingClientRect();
    return { left, top };
  };
  const grip = () => player().querySelector<HTMLElement>("[data-preview-mini-player-grip]")!;
  return {
    screen,
    container,
    player,
    topLeft,
    grip,
    [Symbol.asyncDispose]: () => stack.disposeAsync(),
  };
}

const centerOf = (element: Element) => {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2 };
};

it("drags from the spot the pointer rests on and reopens there", async () => {
  await using view = await renderFloatingPhone({ width: 1200, height: 800 });
  const { screen, container, grip, player, topLeft } = view;
  const before = topLeft();
  const pressed = centerOf(grip());

  // A real mouse hovers first, and hovering is what opens the controls.
  await userEvent.dragAndDrop(grip(), container, {
    sourcePosition: { x: 10, y: 12 },
    targetPosition: { x: pressed.x - 150, y: pressed.y - 200 },
  });
  const dropped = topLeft();
  expect(dropped).toEqual({ left: before.left - 150, top: before.top - 200 });
  expect(screen.getByTestId("stream").element()).toBe(
    document.elementFromPoint(centerOf(player()).x, centerOf(player()).y),
  );

  await userEvent.click(screen.getByRole("button", { name: "Close floating preview" }));
  expect(player()).toBeNull();
  await act(() => usePreviewMiniPlayerStore.getState().open(threadRef, phone));
  expect(topLeft()).toEqual(dropped);
});

/** Real touches on a coarse pointer, which synthetic events and the mouse cannot stand in for. */
async function touchScreen() {
  const session = cdp();
  await session.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", x: number, y: number) =>
    act(() =>
      session.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x, y }],
      }),
    );
  return {
    drag: async (from: { x: number; y: number }, delta: { x: number; y: number }) => {
      await touch("touchStart", from.x, from.y);
      await touch("touchMove", from.x + delta.x / 2, from.y + delta.y / 2);
      await touch("touchMove", from.x + delta.x, from.y + delta.y);
      await touch("touchEnd", from.x + delta.x, from.y + delta.y);
    },
    [Symbol.asyncDispose]: async () => {
      await session.send("Emulation.setTouchEmulationEnabled", { enabled: false });
    },
  };
}

it("keeps touch drags, control taps and the resize corner apart on a narrow screen", async () => {
  await using view = await renderFloatingPhone({ width: 390, height: 600 });
  await using screenTouch = await touchScreen();
  const { screen, grip, player, topLeft } = view;
  const start = topLeft();
  const hit = (x: number, y: number) => document.elementFromPoint(x, y)!;

  await screenTouch.drag(centerOf(grip()), { x: -40, y: -30 });
  expect(topLeft()).toEqual({ left: start.left - 40, top: start.top - 30 });
  // Past both edges it stops at the canvas gap instead of leaving the screen.
  await screenTouch.drag(centerOf(grip()), { x: -300, y: -300 });
  expect(topLeft()).toEqual({ left: 12, top: 12 });

  const close = screen.getByRole("button", { name: "Close floating preview" });
  const resting = centerOf(grip());
  await screenTouch.drag(resting, { x: 0, y: 0 });
  // The hidden button already has its full size, so only a hit shows that the controls opened.
  await vi.waitFor(() => {
    const at = centerOf(close.element());
    expect(close.element().contains(hit(at.x, at.y))).toBe(true);
  });
  expect(close.element().getBoundingClientRect().width).toBeGreaterThanOrEqual(24);
  expect(centerOf(grip())).toEqual(resting);
  const gripBox = grip().getBoundingClientRect();
  expect(grip().contains(hit(gripBox.left + 1, resting.y))).toBe(true);
  const corner = player().getBoundingClientRect();
  expect(
    hit(corner.right + 1, corner.top - 1).getAttribute("data-preview-mini-player-resize"),
  ).toBe("northeast");

  await screenTouch.drag(resting, { x: 30, y: 20 });
  expect(topLeft()).toEqual({ left: 42, top: 32 });
});
