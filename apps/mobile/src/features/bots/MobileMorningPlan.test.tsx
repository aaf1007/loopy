import { ProjectId, ThreadId } from "@t3tools/contracts";
import type { FixResult, MorningReport, MorningReview } from "@t3tools/contracts";
import { beforeEach, expect, it, vi } from "vite-plus/test";
import { environmentId, hostCommand, mount } from "./proof/cards.test-support";
import { serverEnvironment } from "../../state/server";
import { MorningControl } from "./MobileMorningPlan";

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
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/SheetHeader", () => ({ SheetCloseButton: () => null }));
vi.mock("../threads/MobileBots", () => ({ MobileBotBadge: () => null }));
vi.mock("../../state/server", async () => ({
  serverEnvironment: {
    morningDecision: (await import("./proof/cards.test-support")).hostCommand("morning"),
  },
}));
const { calls } = serverEnvironment.morningDecision as unknown as ReturnType<typeof hostCommand>;
const id = "29e54990-60c1-4625-b6ef-f136c98535db";
const threadId = ThreadId.make("checkout");
const plan: MorningReview = {
  id,
  revision: 3,
  owner: { kind: "home", id: "loopy", revision: 2 },
  projectId: ProjectId.make("store"),
  projectTitle: "Store",
  workspaceRoot: "/projects/store",
  baseSha: "a".repeat(40),
  source: { key: "support", revision: 1, kind: "mail", account: "a", label: "Desk", sample: true },
  calendar: null,
  timeZone: "UTC",
  nextReportAt: "2099-01-02T08:00:00.000Z",
  expiresAt: "2099-01-07T01:00:00.000Z",
  checkoutSetup: "b".repeat(64),
  state: "active",
};
const at = "2026-12-29T08:00:00.000Z";
const item = { entry: "urgent", entryRevision: 1, title: "Private subject", at, due: null };
const report: MorningReport = {
  observedAt: at,
  sourceVersion: "1",
  preparation: "missed",
  brief: null,
  items: [{ ...item, eligible: true }],
  meetings: [],
  limited: true,
};
const checkout = (entry: string, planId = id, revision = plan.revision) =>
  ({
    job: {
      threadId,
      origin: plan.owner,
      projectId: plan.projectId,
      baseSha: plan.baseSha,
      source: "support",
      assignment: {
        id: planId,
        revision,
        source: { key: plan.source.key, revision: plan.source.revision },
        entry,
        entryRevision: 1,
      },
    },
  }) as FixResult;
const onRefresh = vi.fn(),
  onOpenThread = vi.fn();
beforeEach(() => {
  calls.length = 0;
  vi.clearAllMocks();
});
const display = (
  change: Partial<Omit<MorningReview, "checkoutSetup">> = {},
  latest: MorningReport | null = null,
  results: readonly FixResult[] = [],
  saved: MorningReview = plan,
) => (
  <MorningControl
    {...{ environmentId, onRefresh, onOpenThread, results }}
    label="Host"
    plan={{ ...saved, ...change }}
    report={latest}
  />
);

it("keeps only controls after the source changes with the sheet open", async () => {
  using card = mount(display({}, report));
  await card.tap("Morning plan");
  const restricted = (state: "active" | "paused", revision: number) => (
    <MorningControl
      environmentId={environmentId}
      label="Host"
      results={[]}
      onRefresh={onRefresh}
      onOpenThread={onOpenThread}
      plan={{ id, revision, owner: plan.owner, state }}
      report={null}
    />
  );
  card.rerender(restricted("active", 3));
  expect(card.text()).toContain("Plan details are hidden");
  expect(card.text()).not.toMatch(/Store|Desk|Private subject|7:30|checkout.html|Latest brief/);
  await card.tap("Pause");
  expect(calls[0]!.input).toEqual({ id, revision: 3, action: "pause" });
  await calls[0]!.succeed({});
  card.rerender(restricted("paused", 4));
  expect(card.buttons()).toEqual(["Morning plan paused", "Revoke"]);
  // Both the opener and the sheet identify the state after a pause on another device.
  expect(card.text().match(/Morning plan paused/g)).toHaveLength(2);
  await card.tap("Revoke");
  await card.tap("Revoke plan");
  expect(calls[1]!.input).toEqual({ id, revision: 4, action: "revoke" });
  await calls[1]!.succeed({});
});

it("pauses and revokes only the displayed revision and leaves resuming to the computer", async () => {
  using card = mount(display());
  expect(card.buttons()).toEqual(["Morning plan"]);
  await card.tap("Morning plan");
  for (const term of [
    "Next report",
    "Host",
    "Store",
    "/projects/store",
    "7:30",
    "checkout.html",
    "8 AM",
    "awake",
  ])
    expect(card.text()).toContain(term);
  await card.tap("Pause", 2);
  expect(calls.map((call) => call.input)).toEqual([{ id, revision: 3, action: "pause" }]);
  await calls[0]!.refuse();
  expect(onRefresh).toHaveBeenCalledOnce();
  expect(card.text()).toContain("Couldn’t update this plan");
  await card.tap("Pause");
  await calls[1]!.succeed({});
  expect(card.text()).not.toContain("Couldn’t update this plan");
  // The reply can arrive before the feed's next revision.
  await card.tap("Revoke");
  expect(calls).toHaveLength(2);
  card.rerender(display({ state: "paused", revision: 4 }));
  expect(card.text()).toContain("Resume this plan on your computer.");
  expect(card.text()).not.toContain("Next report");
  expect(card.button("Pause")).toBeUndefined();
  expect(card.button("Resume")).toBeUndefined();
  await card.tap("Revoke");
  expect(calls).toHaveLength(2);
  await card.tap("Cancel");
  expect(card.button("Revoke plan")).toBeUndefined();
  await card.tap("Revoke");
  await card.tap("Revoke plan", 2);
  expect(calls).toHaveLength(3);
  expect(calls[2]!.input).toEqual({ id, revision: 4, action: "revoke" });
});

it("summarizes the latest brief without its contents and links only its own checkout", async () => {
  using card = mount(
    display({}, report, [
      checkout("urgent", "another-plan"),
      checkout("older report"),
      checkout("urgent", id, plan.revision - 1),
    ]),
  );
  await card.tap("Morning plan");
  for (const part of ["1 report", "records are missing", "window passed"])
    expect(card.text()).toContain(part);
  expect(card.text()).not.toContain(item.title);
  expect(card.button("Open checkout")).toBeUndefined();
  card.rerender(display({}, { ...report, preparation: "interrupted" }, [checkout("urgent")]));
  expect(card.text()).toContain("interrupted. It won’t retry");
  expect(onOpenThread).not.toHaveBeenCalled();
  await card.tap("Open checkout");
  expect(onOpenThread).toHaveBeenCalledExactlyOnceWith(threadId);
  expect(card.buttons()).toEqual(["Morning plan"]);
});

it("lets a phone pause a read-only plan without suggesting it missed a check", async () => {
  const { checkoutSetup: _, ...manual } = plan;
  using card = mount(display({}, report, [], manual));
  await card.tap("Morning plan");
  expect(card.text()).toContain("Nothing is scheduled.");
  expect(card.text()).toContain("1 report");
  expect(card.text()).not.toContain("window passed");
  expect(card.buttons()).toEqual(["Morning plan", "Pause", "Revoke"]);
  await card.tap("Pause");
  expect(calls[0]?.input).toEqual({ id, revision: plan.revision, action: "pause" });
  await calls[0]!.succeed({});
  card.rerender(display({ state: "paused", revision: 4 }, null, [], manual));
  expect(card.button("Pause")).toBeUndefined();
  await card.tap("Revoke");
  expect(calls).toHaveLength(1);
  await card.tap("Revoke plan");
  expect(calls[1]?.input).toEqual({ id, revision: 4, action: "revoke" });
  await calls[1]!.succeed({});
});

it.each([{ allowed: false }, { connected: false }])(
  "hides an open plan and its actions when a paired session changes: %o",
  async (access) => {
    using card = mount(display({}, report));
    await card.tap("Morning plan");
    await card.tap("Revoke");
    expect(card.button("Revoke plan")).toBeDefined();
    card.setAccess(access);
    expect(card.buttons()).toEqual(["Morning plan"]);
    expect(card.text()).not.toContain("Store");
    expect(card.text()).not.toContain("1 report");
    card.setAccess({ allowed: true, connected: true });
    expect(card.button("Revoke")).toBeDefined();
    expect(calls).toHaveLength(0);
  },
);
