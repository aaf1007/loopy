import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { AgentCursor, type AgentCursorMessage, agentPointer } from "./AgentCursor.ts";
import { BrowserControlInterrupted, SessionControl } from "./SessionControl.ts";

const VIEWPORT = { width: 800, height: 600 };

function setup(...viewers: ReadonlyArray<string>) {
  const watchers = new Set(viewers);
  const sent: Array<AgentCursorMessage> = [];
  const cursor: AgentCursor = new AgentCursor(
    () => [...watchers],
    (message) => sent.push(message),
  );
  const control = new SessionControl("agent", () => cursor.hide());
  const point = agentPointer({ cursor, control }, VIEWPORT, 15_000);
  const state = { done: false };
  const click = (x = 40, y = 60) => {
    state.done = false;
    return point({ x, y }, "click").then(() => {
      state.done = true;
    });
  };
  return { watchers, sent, cursor, control, point, click, state };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("AgentCursor", () => {
  it("clicks when the first of several viewers has seen the cursor arrive", async () => {
    const { sent, cursor, click, state } = setup("phone", "laptop");
    const clicked = click();
    await vi.advanceTimersByTimeAsync(400);
    expect(state.done).toBe(false);
    cursor.arrived("laptop", sent[0]!.sequence, true);
    await clicked;
    expect(sent.map(({ phase, action, x, y }) => ({ phase, action, x, y }))).toEqual([
      { phase: "move", action: "click", x: 40, y: 60 },
      { phase: "click", action: "click", x: 40, y: 60 },
    ]);
  });

  it("clicks after 1.5 seconds when a viewer never answers", async () => {
    const { click, state } = setup("older app");
    const clicked = click();
    await vi.advanceTimersByTimeAsync(1_499);
    expect(state.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await clicked;
  });

  it("keeps waiting on stale and repeated answers to an earlier move", async () => {
    const { sent, cursor, click, state } = setup("viewer");
    const first = click();
    const stale = sent[0]!.sequence;
    cursor.arrived("viewer", stale, true);
    await first;
    const second = click(300, 200);
    cursor.arrived("viewer", stale, true);
    cursor.arrived("viewer", stale, false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(state.done).toBe(false);
    cursor.arrived("viewer", sent.at(-1)!.sequence, true);
    await second;
  });

  it("does not wait when nobody is watching, but keeps the cursor for the next viewer", async () => {
    const { cursor, click } = setup();
    await click();
    expect(cursor.current).toMatchObject({ phase: "move", x: 40, y: 60 });
  });

  it.each([
    ["leaves", (cursor: AgentCursor) => cursor.left("viewer")],
    [
      "says it is not showing the cursor",
      (cursor: AgentCursor) => cursor.arrived("viewer", cursor.current!.sequence, false),
    ],
  ])("stops waiting once the last viewer %s", async (_case, stopWatching) => {
    const { cursor, click, state } = setup("viewer", "other");
    const clicked = click();
    cursor.left("other");
    await vi.advanceTimersByTimeAsync(100);
    expect(state.done).toBe(false);
    stopWatching(cursor);
    await clicked;
  });

  it("does not click for a person who takes the tab while the cursor flies", async () => {
    const { sent, control, click } = setup("viewer");
    const clicked = expect(click()).rejects.toThrow(BrowserControlInterrupted);
    await control.take("viewer");
    await clicked;
    expect(sent.map((message) => message.phase)).toEqual(["move", "hide"]);
  });

  it("waits no longer than a flight before it types, scrolls or hovers", async () => {
    const { point, sent } = setup("older app");
    const typed = point(async () => ({ x: 10, y: 20, width: 100, height: 40 }), "type");
    await vi.advanceTimersByTimeAsync(502);
    await typed;
    expect(sent).toMatchObject([{ phase: "move", action: "type", x: 60, y: 40 }]);
  });

  it("points at the middle of the part that is on screen", async () => {
    const { point, sent } = setup("viewer");
    void point(async () => ({ x: 100, y: 400, width: 200, height: 5_000 }), "scroll");
    await vi.advanceTimersByTimeAsync(0);
    void point(async () => ({ x: 0, y: 0, width: Infinity, height: Infinity }), "scroll");
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toMatchObject([
      { x: 200, y: 500 },
      { x: 400, y: 300 },
    ]);
  });

  it("looks a target up only while someone watches, and a failed lookup never fails the action", async () => {
    const lookUp = vi.fn(async () => Promise.reject(new Error("detached")));
    const { point, watchers } = setup();
    await point(lookUp, "type");
    expect(lookUp).not.toHaveBeenCalled();
    watchers.add("viewer");
    await point(lookUp, "type");
    expect(lookUp).toHaveBeenCalledOnce();
  });

  it("names a key press where the cursor already is", async () => {
    const { point, click, cursor, sent } = setup("viewer");
    await point(null, "press");
    expect(sent).toEqual([]);
    const clicked = click();
    cursor.arrived("viewer", sent[0]!.sequence, true);
    await clicked;
    await point(null, "press");
    expect(sent.at(-1)).toMatchObject({ phase: "move", action: "press", x: 40, y: 60 });
  });

  it("hides after a pause when no turn will say that the agent is done", async () => {
    const { cursor, click, sent } = setup();
    await click();
    cursor.hideSoon();
    await vi.advanceTimersByTimeAsync(1_000);
    await click(50, 50);
    cursor.hideSoon();
    await vi.advanceTimersByTimeAsync(1_999);
    expect(cursor.current).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(cursor.current).toBeNull();
    expect(sent.at(-1)!.phase).toBe("hide");
  });
});
