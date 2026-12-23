// @effect-diagnostics globalDate:off -- Tests exercise local calendar snooze options.
import { DEFAULT_SNOOZE_PRESETS, MAX_SNOOZE_PRESETS } from "@t3tools/contracts/settings";
import { mFallback } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import {
  nextSnoozeOption,
  previewSnoozeOptions,
  sameSnoozeOptions,
  sortSnoozeRows,
  splitSnoozeMinutes,
} from "./snoozeOptions.ts";
import { snoozePresetId } from "./threadSettled.ts";

// A Wednesday, 16:00 local, so 20 hours wakes tomorrow and today 09:00 has passed.
const now = new Date(2026, 9, 28, 16, 0);

describe("sortSnoozeRows", () => {
  it("orders rows by wake time and puts a passed today option last", () => {
    const sorted = sortSnoozeRows(
      [
        { kind: "after", minutes: 20 * 60 },
        { kind: "at", day: "today", time: "09:00" },
        { kind: "at", day: "today", time: "18:00" },
        { kind: "after", minutes: 60 },
      ],
      ["20h", "passed", "evening", "1h"],
      now,
    );
    expect(sorted.keys).toEqual(["1h", "evening", "20h", "passed"]);
  });
});

describe("previewSnoozeOptions", () => {
  it("says why an option is missing from the menu", () => {
    const previews = previewSnoozeOptions(
      [
        { kind: "after", minutes: 120 },
        { kind: "after", minutes: 120 },
        { kind: "at", day: "today", time: "18:00" },
        { kind: "at", day: "today", time: "09:00" },
      ],
      now,
      {},
      mFallback,
    );
    expect(previews.map(({ status }) => status)).toEqual([
      "listed",
      "duplicate",
      "same-time",
      "passed",
    ]);
  });
});

it("offers a new option until the list is full", () => {
  const presets = [...DEFAULT_SNOOZE_PRESETS];
  while (presets.length < MAX_SNOOZE_PRESETS) presets.push(nextSnoozeOption(presets));
  expect(new Set(presets.map(snoozePresetId)).size).toBe(MAX_SNOOZE_PRESETS);
});

it("ignores row order when comparing lists", () => {
  const reversed = DEFAULT_SNOOZE_PRESETS.map((_, index) => DEFAULT_SNOOZE_PRESETS.at(-1 - index)!);
  expect(sameSnoozeOptions(DEFAULT_SNOOZE_PRESETS, reversed)).toBe(true);
  expect(sameSnoozeOptions(DEFAULT_SNOOZE_PRESETS, reversed.slice(1))).toBe(false);
});

it("splits a duration into its largest whole unit", () => {
  expect(splitSnoozeMinutes(90)).toEqual({ amount: 90, unit: "minutes" });
  expect(splitSnoozeMinutes(180)).toEqual({ amount: 3, unit: "hours" });
  expect(splitSnoozeMinutes(2880)).toEqual({ amount: 2, unit: "days" });
});
