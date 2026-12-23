import { describe, expect, it } from "vite-plus/test";

import {
  AGENT_CURSOR_MAX_FLIGHT_MS,
  type AgentCursorPose,
  agentCursorPlacement,
  agentCursorPose,
  createAgentCursorFlight,
} from "./agentCursor.ts";

const at = (x: number, y: number) => ({ x, y });

describe("agentCursorPose", () => {
  it.each([
    ["a short hop", at(100, 100), at(160, 100)],
    ["a long flight", at(0, 0), at(900, 500)],
  ])("bows %s and lands it exactly within the longest flight", (_name, from, to) => {
    const middle = agentCursorPose(from, to, 80)!;
    const onLine = from.y + ((middle.x - from.x) / (to.x - from.x)) * (to.y - from.y);
    expect(middle.y).toBeLessThan(onLine);
    expect(middle.turn).toBeGreaterThan(0);
    expect(agentCursorPose(from, to, AGENT_CURSOR_MAX_FLIGHT_MS)).toBeNull();
    expect(agentCursorPose(from, to, 224)!.x).toBeLessThanOrEqual(to.x);
  });

  it("has nothing to fly when it is already there", () => {
    expect(agentCursorPose(at(5, 5), at(5, 5), 0)).toBeNull();
  });
});

describe("agentCursorPlacement", () => {
  const surface = { width: 800, height: 600 };
  it.each([
    ["in the open", at(400, 300), 40, { labelLeft: false, labelAbove: false }],
    ["near the right edge", at(720, 300), 40, { labelLeft: true, labelAbove: false }],
    ["near the bottom edge", at(400, 560), 40, { labelLeft: false, labelAbove: true }],
    ["in the bottom right corner", at(790, 590), 40, { labelLeft: true, labelAbove: true }],
    ["with a long translated label", at(640, 300), 150, { labelLeft: true, labelAbove: false }],
  ])("keeps the label on screen %s", (_name, point, labelWidth, expected) => {
    expect(agentCursorPlacement(point, surface, labelWidth)).toMatchObject(expected);
  });

  it("keeps the label on the roomier side of a narrow surface", () => {
    expect(agentCursorPlacement(at(30, 40), { width: 90, height: 160 }, 60).labelLeft).toBe(false);
  });

  it("keeps the arrow inside the surface", () => {
    expect(agentCursorPlacement(at(-20, 900), surface, 40)).toMatchObject({ x: 11, y: 586 });
  });
});

describe("createAgentCursorFlight", () => {
  function setup() {
    let now = 0;
    let nextId = 0;
    const frames = new Map<number, () => void>();
    const drawn: Array<AgentCursorPose> = [];
    const landings: Array<string> = [];
    const flight = createAgentCursorFlight({
      now: () => now,
      requestFrame: (run) => {
        frames.set(++nextId, run);
        return nextId;
      },
      cancelFrame: (id) => frames.delete(id),
      draw: (pose) => drawn.push(pose),
    });
    return {
      flight,
      frames,
      drawn,
      landings,
      landed: (name: string) => (seen: boolean) => landings.push(`${name}:${seen}`),
      frame: (ms: number) => {
        now += ms;
        const due = [...frames.values()];
        frames.clear();
        for (const run of due) run();
      },
    };
  }

  it("asks for no more frames once it has landed", () => {
    const { flight, frames, drawn, landings, landed, frame } = setup();
    flight.fly(at(600, 300), at(100, 100), landed("a"));
    frame(16);
    expect(frames.size).toBe(1);
    expect(landings).toEqual([]);
    frame(600);
    expect(landings).toEqual(["a:true"]);
    expect(drawn.at(-1)).toEqual({ x: 600, y: 300, turn: 0, scaleX: 1, scaleY: 1 });
    expect(frames.size).toBe(0);
    expect(flight.flying).toBe(false);
  });

  it("turns a flight around from where it is, and reports the one it replaced as not seen", () => {
    const { flight, frames, drawn, landings, landed, frame } = setup();
    flight.fly(at(600, 300), at(100, 100), landed("a"));
    frame(100);
    const position = drawn.at(-1)!;
    flight.fly(at(100, 100), at(0, 0), landed("b"));
    frame(0);
    expect(drawn.at(-1)).toMatchObject({ x: position.x, y: position.y });
    expect(landings).toEqual(["a:false"]);
    expect(frames.size).toBe(1);
  });

  it.each([
    ["placed", true],
    ["stopped", false],
  ])("ends the loop when it is %s mid-flight", (how, seen) => {
    const { flight, frames, landings, landed, frame } = setup();
    flight.fly(at(600, 300), at(100, 100), landed("a"));
    frame(16);
    if (how === "placed") flight.place(at(50, 50), true);
    else flight.stop();
    expect(landings).toEqual([`a:${seen}`]);
    expect(frames.size).toBe(0);
  });
});
