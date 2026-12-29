import { expect, it } from "vite-plus/test";
import { homeJob, attentionFor } from "./botJobs.ts";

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
