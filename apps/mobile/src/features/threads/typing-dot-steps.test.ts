import { afterEach, expect, it, vi } from "vite-plus/test";

import { startTypingDotSteps } from "./typing-dot-steps";

afterEach(() => vi.useRealTimers());

it("lights each dot in turn, rests, and stops when asked", () => {
  vi.useFakeTimers();
  const values: number[] = [];
  const stop = startTypingDotSteps({ setValue: (value) => values.push(value) });
  vi.advanceTimersByTime(320 * 5);
  expect(values).toEqual([0, 1, 2, 3, 0, 1]);
  stop();
  vi.advanceTimersByTime(3_200);
  expect(values).toHaveLength(6);
  expect(vi.getTimerCount()).toBe(0);
});
