import { describe, expect, it } from "vite-plus/test";

import { shouldShowDesktopUpdateCheckIcon } from "./DesktopUpdateStatusIcon";

describe("shouldShowDesktopUpdateCheckIcon", () => {
  it.each([
    { isChecking: true, isAnimationLatched: false, hasUpdateDetails: true, expected: true },
    { isChecking: false, isAnimationLatched: true, hasUpdateDetails: false, expected: true },
    // A spin paused while the window was hidden never completes, so the latch never clears.
    { isChecking: false, isAnimationLatched: true, hasUpdateDetails: true, expected: false },
  ])(
    "checking=$isChecking latched=$isAnimationLatched details=$hasUpdateDetails -> $expected",
    ({ expected, ...input }) => {
      expect(shouldShowDesktopUpdateCheckIcon({ ...input, prefersReducedMotion: false })).toBe(
        expected,
      );
    },
  );
});
