import { expect, it } from "vite-plus/test";

import { createAgentPresses, pressKind } from "./AgentPresses.ts";

it.each([
  ["Input.dispatchMouseEvent", "mousePressed", "pointer"],
  ["Input.dispatchMouseEvent", "mouseMoved", null],
  ["Input.dispatchTouchEvent", "touchStart", "pointer"],
  ["Input.dispatchKeyEvent", "rawKeyDown", "key"],
  ["Input.dispatchKeyEvent", "keyDown", "key"],
  ["Input.dispatchKeyEvent", "keyUp", null],
  ["Runtime.evaluate", undefined, null],
] as const)("reads %s %s as a press of kind %s", (method, type, kind) => {
  expect(pressKind(method, { type })).toBe(kind);
});

it("claims only presses of the agent's kind, from the send until just after its reply", async () => {
  let now = 1_000;
  const presses = createAgentPresses(() => now);
  const reply = Promise.withResolvers<string>();
  const sent = presses.during("key", reply.promise);

  now += 5_000;
  expect(presses.made("key")).toBe(true);
  expect(presses.made("pointer")).toBe(false);

  reply.resolve("done");
  expect(await sent).toBe("done");
  now += 100;
  expect(presses.made("key")).toBe(true);
  now += 100;
  expect(presses.made("key")).toBe(false);
});

it("stops claiming presses once an unanswered one is abandoned", () => {
  let now = 1_000;
  const presses = createAgentPresses(() => now);
  void presses.during("key", new Promise(() => {}));
  presses.abandon();
  expect(presses.made("key")).toBe(true);
  now += 200;
  expect(presses.made("key")).toBe(false);
});
