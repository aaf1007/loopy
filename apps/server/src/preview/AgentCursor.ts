// @effect-diagnostics globalTimers:off - Runs inside the Promise-based tab operations, like SessionControl.
import type { PreviewPointerAction } from "@t3tools/contracts";
import {
  AGENT_CURSOR_MAX_FLIGHT_MS,
  type AgentCursorPoint,
  type AgentCursorSize,
} from "@t3tools/shared/agentCursor";

import { BrowserControlInterrupted, type SessionControl } from "./SessionControl.ts";

export interface AgentCursorMessage extends AgentCursorPoint {
  readonly phase: "move" | "click" | "hide";
  readonly sequence: number;
  readonly action: PreviewPointerAction;
}

/** In page CSS px; may reach outside the viewport. */
export type PointerArea = AgentCursorPoint & AgentCursorSize;

/**
 * Shows the agent's cursor before an action. A target the action has no point for is looked up
 * only while someone watches, and null leaves the cursor where it is.
 */
export type PointerReporter = (
  target: AgentCursorPoint | (() => Promise<PointerArea | null>) | null,
  action: PreviewPointerAction,
) => Promise<void>;

/** A viewer that never answers, such as an older client, holds a click up no longer than this. */
const CLICK_ARRIVAL_TIMEOUT_MS = 1_500;
/** Outside a turn nothing says that the agent is done, so its cursor leaves after this pause. */
const LINGER_MS = 2_000;

// Shared by all tabs, so an answer to a closed tab's cursor never matches its successor's.
let lastSequence = 0;

/** One tab's agent cursor: where it is, and whether anyone watching has seen it get there. */
export class AgentCursor {
  private readonly send: (message: AgentCursorMessage) => void;
  private readonly watchers: () => ReadonlyArray<string>;
  private shown: AgentCursorMessage | null = null;
  private waiting: {
    readonly sequence: number;
    readonly watchers: Set<string>;
    readonly release: () => void;
  } | null = null;
  private lingering: ReturnType<typeof setTimeout> | undefined;

  constructor(
    /** Everyone who gets the next message and could answer it. */
    watchers: () => ReadonlyArray<string>,
    send: (message: AgentCursorMessage) => void,
  ) {
    this.watchers = watchers;
    this.send = send;
  }

  /** The "move" that brings a new viewer up to date. */
  get current() {
    return this.shown;
  }

  get watched() {
    return this.watchers().length > 0;
  }

  /**
   * Shows the action at `point`, then waits until one watcher has seen the cursor arrive,
   * none is left to see it, the cursor hides, or `timeoutMs` has passed.
   */
  async move(point: AgentCursorPoint, action: PreviewPointerAction, timeoutMs: number) {
    const watchers = new Set(this.watchers());
    const message = this.show(point, action);
    if (watchers.size === 0) {
      // A desktop tab in the background is not watched, but keeps its cursor for when it is.
      this.send(message);
      return;
    }
    const { promise, resolve } = Promise.withResolvers<void>();
    const timer = setTimeout(resolve, timeoutMs);
    const waiting = { sequence: message.sequence, watchers, release: resolve };
    this.waiting = waiting;
    this.send(message);
    await promise;
    clearTimeout(timer);
    if (this.waiting === waiting) this.waiting = null;
  }

  /** Names the next action without moving; a hidden cursor stays hidden. */
  relabel(action: PreviewPointerAction) {
    if (this.shown) this.send(this.show(this.shown, action));
  }

  click() {
    if (this.shown) this.send({ ...this.shown, phase: "click", sequence: ++lastSequence });
  }

  arrived(watcher: string, sequence: number, drawn: boolean) {
    if (this.waiting?.sequence !== sequence) return;
    if (drawn) this.waiting.release();
    else this.left(watcher);
  }

  left(watcher: string) {
    if (this.waiting?.watchers.delete(watcher) && this.waiting.watchers.size === 0)
      this.waiting.release();
  }

  hide() {
    clearTimeout(this.lingering);
    this.waiting?.release();
    if (!this.shown) return;
    this.send({ ...this.shown, phase: "hide", sequence: ++lastSequence });
    this.shown = null;
  }

  hideSoon() {
    clearTimeout(this.lingering);
    if (!this.shown) return;
    this.lingering = setTimeout(() => this.hide(), LINGER_MS);
  }

  private show({ x, y }: AgentCursorPoint, action: PreviewPointerAction) {
    clearTimeout(this.lingering);
    this.waiting?.release();
    this.shown = { phase: "move", x, y, action, sequence: ++lastSequence };
    return this.shown;
  }
}

const visibleCenter = (area: PointerArea, viewport: AgentCursorSize): AgentCursorPoint => {
  const middle = (start: number, length: number, limit: number) => {
    const clamp = (value: number) => Math.min(Math.max(value, 0), limit);
    return (clamp(start) + clamp(start + length)) / 2;
  };
  return {
    x: middle(area.x, area.width, viewport.width),
    y: middle(area.y, area.height, viewport.height),
  };
};

export const agentPointer =
  (
    { cursor, control }: { readonly cursor: AgentCursor; readonly control: SessionControl },
    viewport: AgentCursorSize,
    deadlineMs: number,
  ): PointerReporter =>
  async (target, action) => {
    const generation = control.generation;
    let point: AgentCursorPoint | null = null;
    if (typeof target !== "function") point = target;
    else if (cursor.watched) {
      const area = await target().catch(() => null);
      point = area && visibleCenter(area, viewport);
    }
    if (point) {
      const timeoutMs =
        action === "click"
          ? Math.min(CLICK_ARRIVAL_TIMEOUT_MS, (deadlineMs - performance.now()) / 2)
          : AGENT_CURSOR_MAX_FLIGHT_MS;
      await cursor.move(point, action, timeoutMs);
    } else cursor.relabel(action);
    // Whoever took the tab while the cursor flew must not get this action's click or keys.
    if (generation !== control.generation) throw new BrowserControlInterrupted();
    if (action === "click") cursor.click();
  };
