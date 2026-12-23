import { deriveLatestContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { findAppBarMenuItem } from "../../components/ui/menuActionItems";
import { m } from "../../i18n/messages";
import { makeThreadShellFixture } from "../../test-fixtures";
import { openThreadMenuItems, type OpenThreadMenuState } from "./openThreadMenu";

const completedRun = {
  completedAt: "2026-12-22T10:05:00.000Z",
} as OpenThreadMenuState["thread"]["latestRun"];

function menu(
  state: Partial<OpenThreadMenuState> = {},
  thread: Partial<OpenThreadMenuState["thread"]> = {},
) {
  const selected: string[] = [];
  const items = openThreadMenuItems(
    {
      thread: makeThreadShellFixture({
        environmentId: EnvironmentId.make("environment-1"),
        id: ThreadId.make("thread-1"),
        title: "Thread",
        branch: "feature/menu",
        latestRun: completedRun,
        ...thread,
      }),
      canOperate: true,
      canFind: true,
      configLoaded: true,
      autoSettleOptOutSupported: true,
      canShareWithGuest: true,
      canTurnIntoProject: true,
      snoozed: false,
      canSnoozeNow: true,
      snoozePresets: [
        { id: "tomorrow", label: "Tomorrow", whenLabel: "9:00 AM", snoozedUntil: "" },
      ] as unknown as OpenThreadMenuState["snoozePresets"],
      workspacePath: "/work/loopy",
      contextWindow: null,
      ...state,
    },
    (action) => selected.push(action),
    m,
  );
  const leaves = (nodes: ReadonlyArray<AppBarMenuItem>): Array<{ id: string; disabled: boolean }> =>
    nodes.flatMap((node) =>
      "items" in node ? leaves(node.items) : [{ id: node.id, disabled: node.disabled === true }],
    );
  return {
    items,
    selected,
    ids: leaves(items).map(({ id }) => id),
    enabled: leaves(items).flatMap(({ id, disabled }) => (disabled ? [] : [id])),
  };
}

it("offers an open thread everything its list row does", () => {
  const { ids, enabled, items, selected } = menu();
  expect(ids).toEqual([
    "find",
    "new-thread-on-branch",
    "pin",
    "settle",
    "snooze:tomorrow",
    "snooze:custom",
    "rename",
    "regenerate-title",
    "mark-unread",
    "share-guest",
    "turn-into-project",
    "auto-settle:enabled",
    "auto-settle:disabled",
    "copy-path",
    "copy-branch",
    "copy-thread",
    "copy-thread-id",
    "archive",
    "delete",
  ]);
  expect(enabled).toEqual(ids);
  findAppBarMenuItem(items, "snooze:tomorrow")?.onPress();
  expect(selected).toEqual(["snooze:tomorrow"]);
});

it("offers the way back out of each state", () => {
  const { ids } = menu(
    { snoozed: true },
    { pinnedAt: "2026-12-22T10:00:00.000Z", settledOverride: "settled" },
  );
  expect(ids).toEqual(expect.arrayContaining(["unpin", "unsettle", "unsnooze"]));
  expect(ids).not.toEqual(expect.arrayContaining(["pin"]));
  expect(ids).not.toEqual(expect.arrayContaining(["settle"]));
  expect(ids.some((id) => id.startsWith("snooze:"))).toBe(false);
});

it("leaves a connection that cannot change threads only what changes nothing", () => {
  expect(menu({ canOperate: false }).enabled).toEqual([
    "find",
    "new-thread-on-branch",
    "mark-unread",
    "share-guest",
    "copy-path",
    "copy-branch",
    "copy-thread",
    "copy-thread-id",
  ]);
});

it("holds archiving and snoozing back while they would be refused", () => {
  const { enabled } = menu(
    { canSnoozeNow: false },
    { runtime: { status: "running" } as OpenThreadMenuState["thread"]["runtime"] },
  );
  expect(enabled).not.toContain("archive");
  expect(enabled).not.toContain("turn-into-project");
  expect(enabled).not.toContain("mark-unread");
  expect(enabled.some((id) => id.startsWith("snooze:"))).toBe(false);
  expect(enabled).toContain("delete");
});

it("keeps list placement away from a bot's Home", () => {
  const { ids } = menu(
    {},
    {
      bot: { id: "0d0f5b0e-8f0e-4a43-9a55-6d0a6d6f3c11", home: true, revision: 1, projectId: null },
    },
  );
  expect(ids).toEqual([
    "find",
    "mark-unread",
    "share-guest",
    "copy-thread",
    "copy-thread-id",
    "delete",
  ]);
});

it("leaves find out when the server cannot search a thread", () => {
  expect(menu({ canFind: false }).ids).not.toContain("find");
});

it("shows how full the context window is", () => {
  const usage = (maxTokens?: number) =>
    deriveLatestContextWindowSnapshot([], {
      usedTokens: 90_000,
      ...(maxTokens === undefined ? {} : { maxTokens }),
      updatedAt: "2026-12-22T10:00:00.000Z",
    } as Parameters<typeof deriveLatestContextWindowSnapshot>[1]);
  expect(
    findAppBarMenuItem(menu({ contextWindow: usage(200_000) }).items, "context-window"),
  ).toEqual(expect.objectContaining({ title: "Context: 45% used", subtitle: "90K / 200K tokens" }));
  expect(findAppBarMenuItem(menu({ contextWindow: usage() }).items, "context-window")).toEqual(
    expect.objectContaining({ title: "Context: 90K tokens used", subtitle: undefined }),
  );
});
