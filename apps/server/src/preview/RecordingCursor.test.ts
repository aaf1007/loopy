// @effect-diagnostics globalTimers:off - Lends its timers to the page script under test.
import * as NodeVM from "node:vm";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import type { AgentCursorMessage } from "./AgentCursor.ts";
import { recordingCursorScript } from "./RecordingCursor.ts";

const PAGE = { x: 0, y: 0, scale: 1, width: 800, height: 600 };

interface PageCursor {
  readonly show: (message: AgentCursorMessage) => Promise<void> | undefined;
  readonly draw: (context: unknown, page: typeof PAGE) => void;
}

function setup() {
  const labels: Array<string> = [];
  const context = new Proxy(
    {
      measureText: (text: string) => ({ width: text.length * 6 }),
      fillText: (text: string) => labels.push(text),
    } as Record<string, unknown>,
    { get: (target, key: string) => (key in target ? target[key] : () => {}) },
  );
  const repaint = vi.fn(() => cursor.draw(context, PAGE));
  // Runs in a context of its own, so a helper it does not carry with it fails here too.
  const createAgentCursor = NodeVM.runInNewContext(`${recordingCursorScript}\ncreateAgentCursor`, {
    Path2D: Object,
    performance,
    setInterval: (run: () => void, ms: number) => setInterval(run, ms),
    clearInterval: (id: ReturnType<typeof setInterval>) => clearInterval(id),
  }) as (repaint: () => void) => PageCursor;
  const cursor = createAgentCursor(repaint);
  cursor.draw(context, PAGE);
  return { cursor, repaint, labels };
}

const message = (phase: AgentCursorMessage["phase"], x: number): AgentCursorMessage => ({
  phase,
  x,
  y: 100,
  sequence: 1,
  action: "scroll",
});

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it("names the action in recordings and stops repainting once the cursor has landed", async () => {
  const { cursor, repaint, labels } = setup();
  let landed = false;
  void cursor.show(message("move", 700))!.then(() => {
    landed = true;
  });
  await vi.advanceTimersByTimeAsync(100);
  expect(landed).toBe(false);
  expect(labels.at(-1)).toBe("Scroll");
  await vi.advanceTimersByTimeAsync(500);
  expect(landed).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
  cursor.show(message("click", 700));
  await vi.advanceTimersByTimeAsync(500);
  expect(vi.getTimerCount()).toBe(0);
  const drawn = labels.length;
  cursor.show(message("hide", 700));
  expect(repaint).toHaveBeenCalled();
  expect(labels).toHaveLength(drawn);
});
