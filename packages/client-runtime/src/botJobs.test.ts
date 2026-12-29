import { expect, it } from "vite-plus/test";
import { homeJob, attentionFor, formatWatchTime } from "./botJobs.ts";

const visibility = { repairs: true, daily: true, demo: true };
const bot = {
  enabled: true,
  repair: { status: "waiting", updatedAt: "2026-12-28T08:00:00Z" },
  checkout: { status: { passed: 3 }, updatedAt: "2026-12-28T08:20:00Z" },
  dailyCheck: { status: "dailyReady", updatedAt: "2026-12-28T08:30:00Z" },
} as const;
it("does not bury a worker question under a later success or expose disabled jobs", () => {
  expect(homeJob(bot, visibility)).toEqual(bot.repair);
  expect(homeJob({ ...bot, enabled: false }, visibility)).toBeUndefined();
  expect(homeJob(bot, { ...visibility, repairs: false })).toEqual(bot.dailyCheck);
  expect(homeJob(bot, { ...visibility, repairs: false, daily: false })).toEqual(bot.checkout);
});
it.each(["dailyReview", "dailyAttention", "fileFailed", "approval", "waiting", "stale"] as const)(
  "marks %s as needing the owner",
  (status) => {
    expect(attentionFor(status)).toBe(true);
  },
);
it.each(["repairDone", "filePassed", "dailyReady", "working", "expired"] as const)(
  "does not interrupt for %s",
  (status) => {
    expect(attentionFor(status)).toBe(false);
  },
);

it("displays the host's wall time even when the phone has different time-zone rules", () => {
  const at = "2026-12-29T02:09:49.000Z";
  const utc = (iso: string) =>
    new Intl.DateTimeFormat(undefined, {
      timeZone: "UTC",
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      second: "2-digit",
    }).format(Date.parse(iso));
  expect(formatWatchTime({ timeZone: "UTC", hostOffsetsMs: { [at]: -7 * 3_600_000 } }, at)).toBe(
    utc("2026-12-28T19:09:49.000Z"),
  );
  expect(formatWatchTime({ timeZone: "Asia/Tokyo", hostOffsetsMs: { [at]: 0 } }, at)).toBe(utc(at));
  expect(formatWatchTime({ timeZone: "UTC" }, at)).toBe(utc(at));
  const clock = new Intl.DateTimeFormat(undefined, {
    timeZone: "UTC",
    hour: "numeric",
    minute: "2-digit",
  });
  expect(
    formatWatchTime({ timeZone: "UTC", hostOffsetsMs: { [at]: -7 * 3_600_000 } }, at, "time"),
  ).toBe(clock.format(Date.parse("2026-12-28T19:09:49.000Z")));
});
