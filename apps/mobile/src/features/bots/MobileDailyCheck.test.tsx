import {
  ProjectId,
  ThreadId,
  type ProjectWatch,
  type ProjectWatchReport,
} from "@t3tools/contracts";
import { beforeEach, expect, it, vi } from "vite-plus/test";
import { environmentId, hostCommand, mount } from "./proof/cards.test-support";
import { serverEnvironment } from "../../state/server";
import { DailyControl, DailyReport } from "./MobileDailyCheck";

const row = vi.hoisted(() => vi.fn());
vi.mock("react-native", async () => ({
  ...(await import("./proof/cards.test-support")).reactNativeMock,
  Modal: "div",
  Keyboard: { dismiss: vi.fn() },
}));
vi.mock("react-native-safe-area-context", () => ({ SafeAreaProvider: "div", SafeAreaView: "div" }));
vi.mock(
  "../../state/presentation",
  async () => (await import("./proof/cards.test-support")).presentationMock,
);
vi.mock("../../components/ui/GlassSurface", () => ({ GlassSurface: () => null }));
vi.mock("../../state/entities", () => ({ useQuietThreadShell: row }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/SheetHeader", () => ({ SheetCloseButton: () => null }));
vi.mock("../threads/MobileBots", () => ({ MobileBotBadge: () => null }));
vi.mock("../../state/server", async () => ({
  serverEnvironment: {
    watchProjectAction: (await import("./proof/cards.test-support")).hostCommand("daily"),
  },
}));
const { calls } = serverEnvironment.watchProjectAction as unknown as ReturnType<typeof hostCommand>;
const id = "29e54990-60c1-4625-b6ef-f136c98535db";
const threadId = ThreadId.make("thread");
const plan: ProjectWatch = {
  id,
  revision: 3,
  projectId: ProjectId.make("store"),
  owner: { kind: "home", id: "loopy", revision: 2 },
  projectTitle: "Store",
  workspaceRoot: "/projects/store",
  timeZone: "UTC",
  state: "review",
  nextReportAt: "2099-01-02T08:00:00.000Z",
  check: { path: "shipping.ts", text: "shipping = 0", expectation: "contains" },
  activeSince: "2026-12-28T12:00:00.000Z",
  reviewUntil: "2099-01-01T01:00:00.000Z",
  expiresAt: "2099-01-07T01:00:00.000Z",
};
const report: ProjectWatchReport = {
  day: "2026-12-29",
  deliveredAt: "2026-12-29T08:00:00.000Z",
  file: "interrupted",
  activity: {
    total: 1,
    working: 0,
    items: [{ threadId, reason: "approval" }],
  },
};
const onRefresh = vi.fn(),
  onOpenThread = vi.fn();
beforeEach(() => {
  calls.length = 0;
  vi.clearAllMocks();
});
const display = (
  state: ProjectWatch["state"],
  revision: number,
  reviewUntil = plan.reviewUntil,
) => (
  <DailyControl
    environmentId={environmentId}
    host="Host"
    onRefresh={onRefresh}
    snapshot={{ kind: "watch", plan: { ...plan, state, revision, reviewUntil }, report: null }}
  />
);
it("opens the full agreement and acts only on the displayed revision", async () => {
  using card = mount(display("review", 3));
  await card.tap("Review daily check");
  expect(calls).toHaveLength(0);
  for (const term of [
    "Store",
    "Host",
    "/projects/store",
    "UTC",
    "shipping.ts",
    "shipping = 0",
    "20 seconds",
    "No edits",
  ])
    expect(card.text()).toContain(term);
  await card.tap("Start daily check", 2);
  expect(calls.map((c) => c.input)).toEqual([{ id, revision: 3, action: "confirm" }]);
  await calls[0]!.succeed({});
  expect(card.text()).not.toContain("Next report");
  card.rerender(display("active", 4));
  expect(card.text()).toContain("Next report");
  await card.tap("Pause");
  expect(calls[1]!.input).toEqual({ id, revision: 4, action: "pause" });
  await calls[1]!.refuse();
  expect(onRefresh).toHaveBeenCalledOnce();
  card.rerender(display("paused", 5));
  expect(card.text()).not.toContain("Next report");
  await card.tap("Resume");
  expect(calls[2]!.input).toEqual({ id, revision: 5, action: "resume" });
  await calls[2]!.succeed({});
  card.rerender(display("active", 6));
  await card.tap("Revoke");
  expect(calls).toHaveLength(3);
  expect(card.button("Revoke plan")).toBeDefined();
  card.rerender(display("paused", 7));
  expect(card.button("Revoke plan")).toBeUndefined();
  await card.tap("Revoke");
  await card.tap("Revoke plan");
  expect(calls[3]!.input).toEqual({ id, revision: 7, action: "revoke" });
});
it.each([{ allowed: false }, { connected: false }])(
  "hides terms and private reports when a paired session changes: %o",
  async (access) => {
    using sheet = mount(display("review", 3));
    await sheet.tap("Review daily check");
    expect(sheet.button("Start daily check")).toBeDefined();
    sheet.setAccess(access);
    expect(sheet.button("Start daily check")).toBeUndefined();
    expect(sheet.button("Decline")).toBeUndefined();
    expect(sheet.text()).not.toContain("shipping.ts");

    using card = mount(
      <DailyReport {...{ environmentId, plan, report, onRefresh, onOpenThread }} />,
    );
    expect(card.button("Dismiss report")).toBeDefined();
    card.setAccess(access);
    expect(card.button("Dismiss report")).toBeUndefined();
    expect(card.text()).not.toContain("Store");
    expect(calls).toHaveLength(0);
  },
);

it("does not offer approval after expiry", async () => {
  using card = mount(display("review", 3, "2020-01-01T00:00:00.000Z"));
  await card.tap("Review daily check");
  expect(card.text()).toContain("expired");
  expect(card.button("Start daily check")).toBeUndefined();
});
it("links to the correct live project thread, removes archived titles and dismisses only this report", async () => {
  const target = { id: threadId, environmentId, projectId: plan.projectId, title: "Follow up" };
  row.mockReturnValue(target);
  const result = () => (
    <DailyReport {...{ environmentId, plan, report, onRefresh, onOpenThread }} />
  );
  using card = mount(result());
  expect(card.text()).toContain("File check interrupted.");
  await card.tap("Follow up · Approval needed");
  expect(onOpenThread).toHaveBeenCalledExactlyOnceWith(threadId);
  row.mockReturnValue({ ...target, archivedAt: plan.activeSince });
  card.rerender(result());
  expect(card.text()).not.toContain("Follow up");
  await card.tap("Dismiss report");
  expect(calls[0]!.input).toEqual({
    action: "dismiss",
    id,
    revision: 3,
    deliveredAt: report.deliveredAt,
  });
});
