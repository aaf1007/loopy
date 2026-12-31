import { weekdayHours } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import * as DateTime from "effect/DateTime";
import { nextWeekday, weekdayStep, readLimitMs } from "./WeekdayWindow.ts";
import { plan, weekday } from "./weekday.testkit.ts";

it.each(weekdayHours)("reserves the chosen local hour %i", (hour) => {
  const next = nextWeekday(DateTime.makeUnsafe("2026-12-31T06:59:59Z"), { hour, timeZone: "UTC" });
  expect(next).toBe("2026-12-31T" + String(hour).padStart(2, "0") + ":00:00.000Z");
});

it.each([
  ["2026-12-31T15:59:59Z", "2026-12-31T16:00:00.000Z"],
  ["2026-12-31T16:00:00Z", "2027-01-01T16:00:00.000Z"],
  ["2026-03-06T16:00:00Z", "2026-03-09T15:00:00.000Z"],
  ["2026-03-07T03:00:00Z", "2026-03-09T15:00:00.000Z"],
  ["2026-03-08T14:50:00Z", "2026-03-09T15:00:00.000Z"],
  ["2025-10-31T16:00:00Z", "2025-11-03T16:00:00.000Z"],
])("chooses the next local weekday after %s including clock changes", (instant, expected) => {
  expect(nextWeekday(DateTime.makeUnsafe(instant), plan)).toBe(expected);
});
it("uses the local day even when the selected time is yesterday in UTC", () => {
  const local = { timeZone: "Asia/Tokyo", hour: 7 as const };
  expect(nextWeekday(DateTime.makeUnsafe("2026-12-31T22:01:00Z"), local)).toBe(
    "2027-01-03T22:00:00.000Z",
  );
});

it.each([
  [-1, "wait"],
  [0, "run"],
  [3_599_999, "run"],
  [3_600_000, "missed"],
  [5 * 86_400_000, "missed"],
])("limits catch-up to the current delivery window (%i ms)", (shift, expected) => {
  const at = DateTime.makeUnsafe(Date.parse(plan.nextAt) + Number(shift));
  const step = weekdayStep(weekday, at);
  expect(step?.type).toBe(expected);
  if (step?.type === "missed" || step?.type === "run")
    expect(Date.parse(step.nextAt)).toBeGreaterThan(DateTime.toEpochMillis(at));
});
it("never reclaims an unfinished read or runs a paused or revoked brief", () => {
  const at = DateTime.makeUnsafe(plan.nextAt);
  const active = {
    ...weekday,
    receipt: { state: "running" as const, dueAt: plan.nextAt, updatedAt: plan.nextAt },
  };
  expect(weekdayStep(active, DateTime.add(at, { milliseconds: readLimitMs }))?.type).toBe("wait");
  expect(weekdayStep(active, DateTime.add(at, { minutes: 2 }))?.type).toBe("interrupted");
  for (const state of ["paused", "blocked"] as const)
    expect(weekdayStep({ plan: { ...plan, state }, receipt: null }, at)).toBeNull();
});
