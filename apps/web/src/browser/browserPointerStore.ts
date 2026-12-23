import type { DesktopPreviewPointerEvent } from "@t3tools/contracts";

type PointerListener = (event: DesktopPreviewPointerEvent) => void;

const latest = new Map<string, DesktopPreviewPointerEvent>();
const listeners = new Map<string, PointerListener>();

/** Returns whether a cursor is mounted for the tab. */
export function applyBrowserPointer(event: DesktopPreviewPointerEvent): boolean {
  if (event.phase === "hide") latest.delete(event.tabId);
  else latest.set(event.tabId, event);
  const listener = listeners.get(event.tabId);
  listener?.(event);
  return listener !== undefined;
}

/** Starts with the tab's current pointer, then passes on every later event. */
export function followBrowserPointer(tabId: string, listener: PointerListener): () => void {
  listeners.set(tabId, listener);
  const current = latest.get(tabId);
  if (current) listener({ ...current, phase: "move" });
  return () => {
    if (listeners.get(tabId) === listener) listeners.delete(tabId);
  };
}

export const forgetBrowserPointer = (tabId: string) => {
  latest.delete(tabId);
};
