import {
  type AgentCursorPointer,
  mountAgentCursor,
} from "@t3tools/client-runtime/preview/agent-cursor";
import type {
  DesktopPreviewAnnotationTheme,
  DesktopPreviewRecordingInput,
} from "@t3tools/contracts";

import {
  DEFAULT_RECORDING_INPUT_OPTIONS,
  recordingKeyLabel,
  recordingKeysAreSensitive,
  type RecordingInputOptions,
  type RecordingKeyPress,
} from "./RecordingInput.ts";

// Modal dialogs, popovers and fullscreen elements paint above any z-index, so the cursors live in
// the top layer as manual popovers and move back to its front whenever the page adds to it.
const POPOVER_RESET =
  "all:initial;margin:0;padding:0;border:0;background:transparent;overflow:visible;inset:auto;animation:none;transition:none;";

/** Draw in guest coordinates; Chromium's native cursor ignores webview CSS placement/scale. Hide it to avoid duplicates. */
export function installRecordingCursor(
  document: Document,
  window: Window,
  options: RecordingInputOptions = DEFAULT_RECORDING_INPUT_OPTIONS,
  emit: (input: DesktopPreviewRecordingInput) => void = () => {},
) {
  const style = document.createElement("style");
  style.textContent =
    "html, html * { cursor: none !important; } [data-t3code-recording-cursor]::backdrop, [data-t3code-recording-agent-cursor]::backdrop { display: none !important; }";
  const cursor = document.createElement("div");
  cursor.setAttribute("aria-hidden", "true");
  cursor.setAttribute("data-t3code-recording-cursor", "");
  cursor.popover = "manual";
  cursor.style.cssText =
    POPOVER_RESET +
    "position:fixed;left:0;top:0;width:16px;height:24px;pointer-events:none;z-index:2147483647;display:none;";
  cursor.innerHTML =
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="24" viewBox="0 0 16 24"><path d="M1 1v18l4-4 4 8 3-1.5-4-8H15Z" fill="black" stroke="white" stroke-width="1.5" stroke-linejoin="round"/></svg>';
  const agentLayer = document.createElement("div");
  agentLayer.setAttribute("aria-hidden", "true");
  agentLayer.setAttribute("data-t3code-recording-agent-cursor", "");
  agentLayer.popover = "manual";
  agentLayer.style.cssText =
    POPOVER_RESET +
    "position:fixed;left:0;top:0;width:100vw;height:100vh;overflow:hidden;pointer-events:none;z-index:2147483647;display:block;";
  document.documentElement.append(style, cursor, agentLayer);
  const agentCursor = mountAgentCursor(agentLayer, {
    project: (point) => point,
    // The app's language and its texts live in the main process, which sends the label itself.
    label: (action) => action || null,
    onArrived: () => {},
  });
  const cursors = [cursor, agentLayer];
  const raise = () => {
    for (const element of cursors) {
      if (!element.isConnected || typeof element.showPopover !== "function") continue;
      if (element.matches(":popover-open")) element.hidePopover();
      element.showPopover();
    }
  };
  raise();
  const dialogObserver = new MutationObserver(raise);
  dialogObserver.observe(document, { subtree: true, attributes: true, attributeFilter: ["open"] });
  const toggle = (event: Event) => {
    if (cursors.some((element) => element === event.target)) return;
    if ("newState" in event && event.newState === "open") raise();
  };
  document.addEventListener("toggle", toggle, true);
  document.addEventListener("fullscreenchange", raise);
  let controller: "human" | "agent" | "none" = "none";
  let humanPoint: { readonly x: number; readonly y: number } | null = null;
  const drawHuman = () => {
    if (!humanPoint) return;
    cursor.style.transform = `translate(${humanPoint.x}px, ${humanPoint.y}px)`;
    cursor.style.display = "block";
  };
  let agentShown = false;
  const hideAgent = () => {
    agentShown = false;
    agentCursor.hide();
  };
  const setController = (
    next: typeof controller,
    point?: { readonly x: number; readonly y: number },
  ) => {
    if (point) humanPoint = point;
    controller = next;
    if (next === "agent") cursor.style.display = "none";
    if (next !== "human") return;
    hideAgent();
    drawHuman();
  };
  const setTheme = (theme: DesktopPreviewAnnotationTheme | null) => {
    const dark = theme?.colorScheme === "dark";
    const [label, text] = dark
      ? [theme.popover, theme.popoverForeground]
      : [theme?.foreground ?? "#262626", theme?.background ?? "white"];
    agentLayer.style.color = theme?.primary ?? "#2563eb";
    agentLayer.style.fontFamily = theme?.fontSans ?? "system-ui, sans-serif";
    agentLayer.style.setProperty("--agent-cursor-label", label);
    agentLayer.style.setProperty("--agent-cursor-label-text", text);
  };
  let lastKeyLabel: string | null = null;
  let pointerHeld = false;
  let pointerFrame: number | undefined;
  let pendingPointer: DesktopPreviewRecordingInput | undefined;
  const cancelPendingPointer = () => {
    if (pointerFrame !== undefined) window.cancelAnimationFrame(pointerFrame);
    pointerFrame = undefined;
    pendingPointer = undefined;
  };
  const keyPress = (input: RecordingKeyPress, held = false) => {
    if (!options.showKeyPresses) return;
    const label = recordingKeysAreSensitive(document)
      ? null
      : recordingKeyLabel(input, /Mac/.test(window.navigator.platform));
    lastKeyLabel = label;
    emit({ type: "key", label, held, width: window.innerWidth });
  };
  const pointer = (
    point: { readonly x: number; readonly y: number },
    phase: "move" | "down" | "up" | "click",
  ) => {
    if (!options.showMousePresses || (phase === "move" && !pointerHeld)) return;
    if (phase === "down") pointerHeld = true;
    if (phase === "up") pointerHeld = false;
    const input: DesktopPreviewRecordingInput = {
      type: "pointer",
      phase,
      ...point,
      width: window.innerWidth,
      height: window.innerHeight,
    };
    if (phase === "move") {
      pendingPointer = input;
      pointerFrame ??= window.requestAnimationFrame(() => {
        pointerFrame = undefined;
        if (pendingPointer) emit(pendingPointer);
        pendingPointer = undefined;
      });
    } else {
      cancelPendingPointer();
      emit(input);
    }
  };
  const followAgent = (next: AgentCursorPointer) => {
    if (next.phase === "hide") {
      hideAgent();
      return;
    }
    agentShown = true;
    cursor.style.display = "none";
    agentCursor.apply(next);
    pointer({ x: next.x, y: next.y }, next.phase);
  };
  const moveHuman = (point: { readonly x: number; readonly y: number }) => {
    // The agent's input moves the page's pointer too; a person's press hides its cursor first.
    if (controller === "agent" || agentShown) return;
    humanPoint = point;
    drawHuman();
  };
  const pointerMove = (event: PointerEvent) => {
    if (event.pointerType === "touch") return;
    const point = { x: event.clientX, y: event.clientY };
    moveHuman(point);
    pointer(point, "move");
  };
  const press = (point: { readonly x: number; readonly y: number }, phase: "down" | "up") => {
    if (phase === "down") moveHuman(point);
    pointer(point, phase);
  };
  const pointerDown = (event: PointerEvent) => {
    if (event.pointerType !== "touch") press({ x: event.clientX, y: event.clientY }, "down");
  };
  const pointerUp = (event: PointerEvent) => {
    if (event.pointerType !== "touch") press({ x: event.clientX, y: event.clientY }, "up");
  };
  const keyDown = (event: KeyboardEvent) => {
    if (event.isComposing || event.repeat) return;
    keyPress(event, true);
  };
  const keyUp = () => {
    if (!options.showKeyPresses) return;
    emit({
      type: "key",
      label: recordingKeysAreSensitive(document) ? null : lastKeyLabel,
      held: false,
      width: window.innerWidth,
    });
  };
  const hide = () => {
    cursor.style.display = "none";
    pointerHeld = false;
    cancelPendingPointer();
    if (options.showKeyPresses || options.showMousePresses) emit({ type: "clear" });
  };
  const leave = (event: PointerEvent) => {
    if (event.relatedTarget === null) hide();
  };
  window.addEventListener("pointermove", pointerMove, true);
  window.addEventListener("pointerdown", pointerDown, true);
  window.addEventListener("pointerup", pointerUp, true);
  window.addEventListener("pointercancel", pointerUp, true);
  window.addEventListener("keydown", keyDown, true);
  window.addEventListener("keyup", keyUp, true);
  window.addEventListener("pointerout", leave, true);
  window.addEventListener("blur", hide);
  return {
    followAgent,
    press,
    keyPress,
    setController,
    setTheme,
    dispose: () => {
      window.removeEventListener("pointermove", pointerMove, true);
      window.removeEventListener("pointerdown", pointerDown, true);
      window.removeEventListener("pointerup", pointerUp, true);
      window.removeEventListener("pointercancel", pointerUp, true);
      window.removeEventListener("keydown", keyDown, true);
      window.removeEventListener("keyup", keyUp, true);
      window.removeEventListener("pointerout", leave, true);
      window.removeEventListener("blur", hide);
      dialogObserver.disconnect();
      document.removeEventListener("toggle", toggle, true);
      document.removeEventListener("fullscreenchange", raise);
      cancelPendingPointer();
      agentCursor.dispose();
      cursor.remove();
      agentLayer.remove();
      style.remove();
    },
  };
}
