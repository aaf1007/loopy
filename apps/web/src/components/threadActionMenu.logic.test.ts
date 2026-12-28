import { describe, expect, it } from "vite-plus/test";

import {
  buildThreadActionMenuItems,
  threadActionRequiresOperate,
  type ThreadActionMenuState,
} from "./threadActionMenu.logic";

const baseState: ThreadActionMenuState = {
  canOperate: true,
  branch: null,
  projectFilter: null,
  isPinned: false,
  isSettled: false,
  autoSettleEnabled: true,
  isSnoozed: false,
  canSnoozeNow: true,
  isRegeneratingTitle: false,
  isRunning: false,
  hasCompletedRun: true,
  supports: {
    settlement: true,
    autoSettleOptOut: true,
    snooze: true,
    pinning: true,
    titleRegeneration: true,
  },
  snoozePresets: [
    { id: "hour", label: "In 1 hour", whenLabel: "3:00 PM", snoozedUntil: "2026-08-07T15:00:00Z" },
  ],
};

describe("buildThreadActionMenuItems", () => {
  it.each([
    { right: true, bottom: false, action: "split-right" },
    { right: false, bottom: true, action: "split-below" },
  ] as const)(
    "offers $action when it fits, even for read-only threads",
    ({ right, bottom, action }) => {
      const items = buildThreadActionMenuItems({
        ...baseState,
        canOperate: false,
        split: { right, bottom },
      });
      expect(items.filter((item) => item.id.startsWith("split-")).map((item) => item.id)).toEqual([
        action,
      ]);
      expect(threadActionRequiresOperate(action)).toBe(false);
    },
  );

  it.each([false, true])(
    "disables both lifecycle directions without permission (reversed: %s)",
    (reversed) => {
      const items = buildThreadActionMenuItems({
        ...baseState,
        canOperate: false,
        isPinned: reversed,
        isSettled: reversed,
        isSnoozed: reversed,
      });
      const expected = reversed
        ? [
            "unpin",
            "unsettle",
            "unsnooze",
            "rename",
            "regenerate-title",
            "auto-settle",
            "archive",
            "delete",
          ]
        : [
            "pin",
            "settle",
            "snooze",
            "rename",
            "regenerate-title",
            "auto-settle",
            "archive",
            "delete",
          ];
      expect(items.filter((item) => item.disabled).map((item) => item.id)).toEqual(expected);
      expect(
        items.find((item) => item.id === "snooze")?.children?.every((child) => child.disabled) ??
          true,
      ).toBe(true);
    },
  );

  it("disables archive and turning into a project while the thread is running", () => {
    const items = buildThreadActionMenuItems({
      ...baseState,
      isRunning: true,
      canTurnIntoProject: true,
    });
    expect(items.find((item) => item.id === "archive")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "turn-into-project")?.disabled).toBe(true);
  });

  it.each([
    ["while the thread is running", { isRunning: true }],
    ["before any run has completed", { hasCompletedRun: false }],
  ])("omits mark unread %s", (_, overrides) => {
    const items = buildThreadActionMenuItems({ ...baseState, ...overrides });
    expect(items.map((item) => item.id)).not.toContain("mark-unread");
  });

  it("leaves list, title and project actions out of a bot's Home", () => {
    const items = buildThreadActionMenuItems({
      ...baseState,
      canFind: true,
      branch: "main",
      projectFilter: { label: "No project", isActive: false },
      canShareWithGuest: true,
      canTurnIntoProject: true,
      botHome: true,
    });
    expect(items.map((item) => item.id)).toEqual([
      "find",
      "mark-unread",
      "share-guest",
      "copy",
      "delete",
    ]);
    expect(items.find((item) => item.id === "copy")?.children?.map((child) => child.id)).toEqual([
      "copy-thread",
      "copy-thread-id",
    ]);
    expect(items.at(-1)?.separatorBefore).toBe(true);
  });

  it("disables only rename where no inline title editor exists", () => {
    const items = buildThreadActionMenuItems({ ...baseState, canRename: false });
    expect(items.filter((item) => item.disabled).map((item) => item.id)).toEqual(["rename"]);
  });
});

describe("Lead actions", () => {
  it.each([
    ["promote-to-lead", "Promote to Lead", true],
    ["edit-lead", "Edit Lead", true],
    ["open-lead", "Open Lead", false],
  ] as const)(
    "offers %s only when available on a project thread",
    (leadAction, label, requiresOperate) => {
      const item = (state: ThreadActionMenuState) =>
        buildThreadActionMenuItems(state).find((row) => row.id === leadAction);
      expect(item(baseState)).toBeUndefined();
      expect(item({ ...baseState, leadAction, botHome: true })).toBeUndefined();
      expect(item({ ...baseState, leadAction, isRunning: true })).toMatchObject({ label });
      expect(threadActionRequiresOperate(leadAction)).toBe(requiresOperate);
    },
  );
});
