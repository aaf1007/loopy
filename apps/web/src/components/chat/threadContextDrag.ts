import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { type RefObject, useEffect, useEffectEvent, useSyncExternalStore } from "react";

import type { ThreadContextDropRef } from "./threadContextDrop.logic";
import { threadDropPreview, threadSplitOptions, type ThreadDropZone } from "./threadLayout";

export const THREAD_CONTEXT_DROP_EVENT = "t3-thread-context-drop";

export function useThreadContextDrop(
  targetRef: RefObject<EventTarget | null>,
  environmentId: EnvironmentId,
  targetKey: string,
  onDrop: (refs: ReadonlyArray<ThreadContextDropRef>, isActive: () => boolean) => void,
) {
  const handleDrop = useEffectEvent(onDrop);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes the target element to thread-context drop events and marks old drops inactive
  useEffect(() => {
    const target = targetRef.current;
    if (!target) return;
    let active = true;
    const listener = (event: Event) =>
      handleDrop((event as CustomEvent<ReadonlyArray<ThreadContextDropRef>>).detail, () => active);
    target.addEventListener(THREAD_CONTEXT_DROP_EVENT, listener);
    return () => {
      active = false;
      target.removeEventListener(THREAD_CONTEXT_DROP_EVENT, listener);
    };
  }, [
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- A new environment or target ends the previous listener, so isActive reports false to drops still in flight for it.
    environmentId,
    targetKey,
    targetRef,
  ]);
}

const DROP_TARGET_ATTRIBUTE = "data-thread-context-drop";
const DROP_OVER_ATTRIBUTE = "data-thread-context-over";

export interface ThreadContextDragGhost {
  readonly x: number;
  readonly y: number;
  readonly title: string;
  readonly count: number;
  readonly preview: ReturnType<typeof threadDropPreview>;
}

let ghost: ThreadContextDragGhost | null = null;
const listeners = new Set<() => void>();

function setGhost(next: ThreadContextDragGhost | null) {
  if (ghost === next) return;
  ghost = next;
  for (const listener of listeners) listener();
}

export function useThreadContextDragGhost(): ThreadContextDragGhost | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => ghost,
    () => null,
  );
}

let overTarget: HTMLElement | null = null;

interface PaneDropTarget {
  readonly tiled: boolean;
  readonly accepts: (ref: ScopedThreadRef) => boolean;
  readonly drop: (ref: ScopedThreadRef, zone: ThreadDropZone) => void;
}

const paneTargets = new WeakMap<HTMLElement, PaneDropTarget>();

export function registerThreadPane(node: HTMLElement, target: PaneDropTarget) {
  paneTargets.set(node, target);
  return () => {
    paneTargets.delete(node);
  };
}

export function activeThreadSplitActions(thread: ScopedThreadRef) {
  const node = document.querySelector<HTMLElement>('[data-thread-pane-active="true"]');
  const pane = node && paneTargets.get(node);
  if (!node || !pane?.accepts(thread)) return null;
  const options = threadSplitOptions(node.getBoundingClientRect());
  return {
    options,
    split: (side: "right" | "bottom") => {
      const current = paneTargets.get(node);
      if (current?.accepts(thread) && threadSplitOptions(node.getBoundingClientRect())[side]) {
        current.drop(thread, side);
      }
    },
  };
}

function findDropTarget(point: { x: number; y: number }, threads: readonly ScopedThreadRef[]) {
  const hit = document.elementFromPoint(point.x, point.y);
  const composer = hit?.closest<HTMLElement>(`[${DROP_TARGET_ATTRIBUTE}]`) ?? null;
  if (
    composer ||
    !hit ||
    threads.length !== 1 ||
    hit.closest("[data-side-chat-pane], [data-preview-panel-mode], [data-terminal-owner]")
  ) {
    return { composer };
  }
  const node = hit.closest<HTMLElement>("[data-thread-pane]");
  const pane = node && paneTargets.get(node);
  const thread = threads[0]!;
  if (!node || !pane || !pane.accepts(thread)) return { composer };
  const { left, top, width, height } = node.getBoundingClientRect();
  const preview = threadDropPreview({ left, top, width, height }, point, pane.tiled);
  return { composer, preview, pane };
}

export function moveThreadContextDrag(
  point: { x: number; y: number },
  label: { title: string; threads: readonly ScopedThreadRef[] },
) {
  const { composer: target, preview } = findDropTarget(point, label.threads);
  if (target !== overTarget) {
    overTarget?.removeAttribute(DROP_OVER_ATTRIBUTE);
    target?.setAttribute(DROP_OVER_ATTRIBUTE, "true");
    overTarget = target;
  }
  setGhost({ ...point, title: label.title, count: label.threads.length, preview: preview ?? null });
}

export function endThreadContextDrag() {
  overTarget?.removeAttribute(DROP_OVER_ATTRIBUTE);
  overTarget = null;
  setGhost(null);
}

export function dropThreadContext(
  point: { x: number; y: number },
  threads: ReadonlyArray<ThreadContextDropRef>,
): boolean {
  if (threads.length === 0) return false;
  const { composer, pane, preview } = findDropTarget(point, threads);
  if (composer) {
    composer.dispatchEvent(new CustomEvent(THREAD_CONTEXT_DROP_EVENT, { detail: threads }));
    return true;
  }
  if (!pane || !preview) return false;
  pane.drop(threads[0]!, preview.zone);
  return true;
}

export function threadContextDropTargetProps() {
  return { [DROP_TARGET_ATTRIBUTE]: "true" } as const;
}
