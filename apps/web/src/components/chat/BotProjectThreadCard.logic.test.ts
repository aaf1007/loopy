import { expect, it } from "vite-plus/test";

import { botProjectThreadStatus } from "./BotProjectThreadCard.logic";

const shell = (
  status: string | null,
  overrides: { hasPendingApprovals?: boolean; hasPendingUserInput?: boolean } = {},
) =>
  ({
    runtime: status === null ? null : { status, lastError: null },
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    deletedAt: null,
    ...overrides,
  }) as Parameters<typeof botProjectThreadStatus>[0];

it("says what a launched project thread is doing, with questions before progress", () => {
  expect(
    [null, "queued", "starting", "running", "waiting", "completed", "failed", "cancelled"].map(
      (status) => botProjectThreadStatus(shell(status)),
    ),
  ).toEqual(["idle", "starting", "starting", "working", "working", "done", "failed", "stopped"]);
  expect(botProjectThreadStatus(shell("running", { hasPendingUserInput: true }))).toBe(
    "needs_answer",
  );
  expect(botProjectThreadStatus(shell("running", { hasPendingApprovals: true }))).toBe(
    "needs_approval",
  );
});

it("falls back when the thread is gone or not loaded", () => {
  expect(botProjectThreadStatus(null)).toBe("unavailable");
  expect(
    botProjectThreadStatus({ ...shell("completed")!, deletedAt: "2026-12-17T00:00:00.000Z" }),
  ).toBe("unavailable");
});
