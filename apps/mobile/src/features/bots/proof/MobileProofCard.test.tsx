import { ProjectId, ThreadId, type FixJob, type FixResult } from "@t3tools/contracts";
import { act, type ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import { environmentId, hostCommand, mount } from "./cards.test-support";

vi.mock("react-native", async () => (await import("./cards.test-support")).reactNativeMock);
vi.mock("../../../components/ui/AppSymbol", () => ({
  SymbolView: ({ name }: { name: string }) => <span aria-label={name} />,
}));
vi.mock("../../../components/ui/GlassSurface", () => ({ GlassSurface: () => null }));
vi.mock("../../../components/ui/Menu", () => ({
  Menu: (props: {
    accessibilityLabel: string;
    actions: ReadonlyArray<{ id: string; title: string }>;
    onPressAction: (event: { nativeEvent: { event: string } }) => void;
    children: ReactNode;
  }) => (
    <div role="menu" aria-label={props.accessibilityLabel}>
      {props.actions.map(({ id, title }) => (
        <button
          key={id}
          type="button"
          onClick={() => props.onPressAction({ nativeEvent: { event: id } })}
        >
          {title}
        </button>
      ))}
    </div>
  ),
}));
vi.mock("../../../components/ui/SegmentedControl", () => ({ SegmentedControl: () => null }));
vi.mock("expo-image", async () => (await import("./cards.test-support")).expoImageMock);
vi.mock("../../threads/MobileBots", () => ({ MobileBotBadge: () => null }));
vi.mock("../../../state/presentation", async () => ({
  ...(await import("./cards.test-support")).presentationMock,
}));
vi.mock("../../../state/server", async () => {
  const { hostCommand } = await import("./cards.test-support");
  return {
    serverEnvironment: {
      privateFixAction: hostCommand("action"),
      privateFixTry: hostCommand("try"),
    },
  };
});

import { serverEnvironment } from "../../../state/server";
import { MobileProofCard } from "./MobileProofCard";

const { calls } = serverEnvironment.privateFixAction as unknown as ReturnType<typeof hostCommand>;
const worker = ThreadId.make("fix-1");
const home = ThreadId.make("home");
const at = "2026-12-28T10:00:00.000Z";
const job = {
  jobId: "1b4e28ba-2fa1-41d2-883f-0016d3cca427",
  revision: 4,
  phase: "verified",
  access: "repair",
  origin: { kind: "home", id: "loopy", revision: 1 },
  projectId: ProjectId.make("app"),
  source: "text",
  guest: true,
  worker: null,
  workerName: "Bolt",
  projectTitle: "Storefront",
  workspaceRoot: "/private/storefront",
  worktreePath: "/private/worktree",
  baseSha: "a".repeat(40),
  threadId: worker,
  runId: null,
  baselineId: "before",
  afterId: "after",
  expiresAt: "2099-01-01T00:00:00.000Z",
  updatedAt: at,
  reason: null,
} as unknown as FixJob;
const observe = (totals: readonly [number, number, number]) =>
  ([4999, 5000, 5001] as const).map((subtotalCents, index) => ({
    subtotalCents,
    totalCents: totals[index]!,
    expectedTotalCents: [5499, 5000, 5001][index]!,
    passed: totals[index] === [5499, 5000, 5001][index],
  }));
const run = (id: string, totals: readonly [number, number, number]) => ({
  id,
  viewport: { width: 480, height: 440 },
  browserVersion: "140.0",
  revision: "b".repeat(64),
  finishedAt: at,
  observations: observe(totals),
  passed: observe(totals).filter(({ passed }) => passed).length,
  failed: observe(totals).filter(({ passed }) => !passed).length,
  exitCode: 0,
  diff: "-total > 5000\n+total >= 5000",
});
const proof = {
  baseline: run("before", [5499, 5500, 5001]),
  after: run("after", [5499, 5000, 5001]),
} as unknown as NonNullable<FixResult["proof"]>;
const proposal: Partial<FixJob> = { phase: "proposed", threadId: null, baselineId: null };

const handlers = { onOpenThread: vi.fn(), onReturn: vi.fn(), onRefresh: vi.fn() };
const view = (
  change: Partial<FixJob> = {},
  evidence: FixResult["proof"] = null,
  threadId: ThreadId | null = home,
  planInactive = false,
) => (
  <MobileProofCard
    environmentId={environmentId}
    label="Studio Mac"
    result={{
      job: { ...job, ...change },
      proof: evidence,
      ...(planInactive ? { planInactive: true as const } : {}),
    }}
    threadId={threadId}
    {...handlers}
  />
);
const fixed = ["Open in Code", "Try checkout", "Checks and changes", "Scope and worktree"];

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
});

it("labels the local morning result without inventing a device or another approval", () => {
  using card = mount(
    view({ phase: "verified", workerName: null, source: "support", preparedByPlan: true }, proof),
  );
  expect(card.text()).toContain("Morning plan");
  expect(card.text()).toContain("Local checkout check · No model used");
  expect(card.text()).not.toContain("Approved on");
  expect(card.button("Approve once")).toBeUndefined();
  card.setAccess({ connected: false });
  expect(card.text()).not.toContain("Morning plan");
});

it("shows what one approval allows before anything runs", async () => {
  using card = mount(view(proposal, null, null));
  expect(card.labels()).toContain("exclamationmark.triangle");
  expect(card.status()).toBe("Needs approval");
  expect(card.text()).toContain("Guest shipping");
  expect(card.text()).toContain("Private worktree · Edit and test");
  expect(card.text()).toContain("Replay (dev) · Studio Mac · main @ aaaaaaaa");
  expect(card.buttons()).toEqual(["Approve once", "Decline", "Scope and worktree"]);
  await card.tap("Approve once");
  expect(calls[0]!.input).toEqual({ action: "approve", jobId: job.jobId, revision: 4 });
  expect(handlers.onOpenThread).not.toHaveBeenCalled();
});

it("waits for a confirmed host decision before naming the approving device", async () => {
  using card = mount(view(proposal, null, null));
  await card.tap("Approve once");
  await calls[0]!.refuse();
  expect(handlers.onRefresh).toHaveBeenCalledOnce();
  expect(card.text()).not.toContain("Approved on");
  card.rerender(view({ revision: 5, approvedByDevice: "tablet" }, proof));
  expect(card.text()).toContain("Approved on tablet");
  card.rerender(view({ revision: 6, phase: "stale" }, null));
  expect(card.text()).not.toContain("This request changed");
  expect(card.button("Approve once")).toBeUndefined();
  card.setAccess({ connected: false });
  expect(card.text()).not.toContain("Approved on");
});

it("keeps Stop first when the worker thread arrives", () => {
  using card = mount(view({ phase: "preparing", threadId: null }));
  expect(card.buttons()[0]).toBe("Stop");
  card.rerender(view({ phase: "checking", revision: 5 }));
  expect(card.buttons().slice(0, 2)).toEqual(["Stop", "Open in Code"]);
});

it("lets the host's running state enable Stop even before the approval reply arrives", async () => {
  using card = mount(view(proposal, null, null));
  await card.tap("Approve once");
  card.rerender(view({ revision: 5, phase: "checking" }, null));
  expect(card.button("Stop")?.disabled).toBe(false);
  await card.tap("Stop");
  expect(calls[1]?.input).toEqual({ action: "stop", jobId: job.jobId, revision: 5 });
  await calls[1]!.refuse();
  await calls[0]!.succeed({});
  expect(card.text()).toContain("confirm the stop");
});

it("withdraws approval at the deadline before the host says so", () => {
  vi.useFakeTimers({ now: Date.parse(at) });
  try {
    using card = mount(view({ ...proposal, expiresAt: "2026-12-28T10:10:00.000Z" }));
    act(() => void vi.advanceTimersByTime(10 * 60_000));
    expect(card.status()).toBe("Approval expired");
    expect(card.labels()).not.toContain("exclamationmark.triangle");
    expect(card.buttons()).toEqual(["Dismiss", "Scope and worktree"]);
  } finally {
    vi.useRealTimers();
  }
});

it.each<[Partial<FixJob>, FixResult["proof"], string, string[]]>([
  [{}, proof, "3 checks passed", ["Keep locally", "Recheck", "Request changes", "Dismiss"]],
  [{}, null, "Checking the result", ["Recheck", "Request changes", "Dismiss"]],
  [{ phase: "kept" }, proof, "Kept locally", ["Recheck", "Request changes", "Dismiss"]],
  [
    { phase: "stale" },
    null,
    "Checkout changed · recheck needed",
    ["Recheck", "Request changes", "Dismiss"],
  ],
  [
    { phase: "unavailable" },
    null,
    "Evidence unavailable",
    ["Recheck", "Request changes", "Dismiss"],
  ],
  [{ phase: "failed" }, null, "Check did not finish", ["Recheck", "Request changes", "Dismiss"]],
  [
    { phase: "reproduced", access: "inspect" },
    proof,
    "Reproduced · no edits",
    ["Recheck", "Dismiss"],
  ],
  [{ phase: "stopped" }, null, "Stopped", ["Dismiss"]],
  [{ phase: "repairing" }, null, "Correcting free shipping", ["Stop"]],
  [{ phase: "stopping" }, null, "Stopping…", ["Stop"]],
])("offers only what %o supports", (change, evidence, status, actions) => {
  using card = mount(view(change, evidence));
  expect(card.status()).toBe(status);
  const shown = card.buttons().filter((name) => !fixed.includes(name!));
  expect(card.button("Try checkout") !== undefined).toBe(evidence !== null);
  expect(shown).toEqual(actions);
});

it("offers a fresh check first when the previous evidence is stale", async () => {
  using card = mount(view({ phase: "stale" }, null));
  expect(card.buttons().slice(0, 2)).toEqual(["Recheck", "Open in Code"]);
  await card.tap("Recheck");
  expect(calls.map((call) => call.input)).toEqual([
    { action: "rerun", jobId: job.jobId, revision: job.revision },
  ]);
});

it("reports failed checks from the evidence, not from the run", () => {
  const failed = { ...proof, after: run("after", [5499, 5500, 5001]) } as unknown as typeof proof;
  using card = mount(view({ phase: "failed" }, failed));
  expect(card.status()).toBe("1 check failed");
  expect(card.text()).toContain("The $50 order still totals $55.00.");
});

it("keeps a pass compact and opens only the requested details without another command", async () => {
  using card = mount(view({}, proof));
  expect(card.button("Try checkout")?.parentElement).toBe(
    card.button("Open in Code")?.parentElement,
  );
  expect(card.button("Checks and changes")?.closest('[role="menu"]')).not.toBeNull();
  expect(card.button("Scope and worktree")?.closest('[role="menu"]')).not.toBeNull();
  expect(card.text()).not.toContain(job.worktreePath);
  await card.tap("Scope and worktree");
  expect(card.text()).toContain(job.worktreePath);
  await card.tap("Checks and changes");
  expect(card.text()).not.toContain(job.worktreePath);
  expect(card.text()).toContain("+total >= 5000");
  card.rerender(view({ revision: job.revision + 1 }, proof));
  expect(card.text()).not.toContain("+total >= 5000");
  expect(calls).toHaveLength(0);
});

it("shows the recorded totals and the change on request", async () => {
  using card = mount(view({}, proof));
  expect(card.text()).not.toContain("+total >= 5000");
  await card.tap("Checks and changes");
  expect(card.labels()).toContain("Subtotal $50.00, Before $55.00, After $50.00, Expected $50.00");
  expect(card.text()).toContain("+total >= 5000");
});

it("keeps proof but closes a pending repair when the plan changes", async () => {
  using card = mount(view({}, proof));
  await card.tap("Request changes");
  expect(card.button("Repair and recheck")).toBeDefined();
  card.rerender(view({}, proof, home, true));
  expect(card.text()).toContain("This plan has changed or ended. You can still review the result.");
  expect(card.button("Repair and recheck")).toBeUndefined();
  expect(card.button("Request changes")).toBeUndefined();
  expect(card.button("Recheck")).toBeUndefined();
  expect(card.button("Try checkout")).toBeDefined();
  expect(card.button("Dismiss")).toBeDefined();
});

it("closes a change request when another device replaces the result", async () => {
  using card = mount(view({}, proof));
  await card.tap("Request changes");
  expect(card.button("Repair and recheck")).toBeDefined();
  card.rerender(view({ revision: 5, phase: "kept" }, proof));
  expect(card.button("Repair and recheck")).toBeUndefined();
  await card.tap("Request changes");
  await card.tap("Repair and recheck");
  expect(calls.map(({ input }) => input)).toEqual([
    { action: "repair", jobId: job.jobId, revision: 5 },
  ]);
});

it("keeps Stop available when the host could not confirm it", async () => {
  using card = mount(view({ phase: "checking" }));
  await card.tap("Stop");
  await calls[0]!.refuse();
  expect(card.text()).toContain("Couldn’t confirm the stop.");
  expect(handlers.onRefresh).toHaveBeenCalledOnce();
  card.rerender(view({ phase: "repairing", revision: 5 }));
  await card.tap("Stop");
  expect(calls[1]!.input).toEqual({ action: "stop", jobId: job.jobId, revision: 5 });
  card.rerender(view({ phase: "stopped", revision: 6 }));
  expect(card.text()).not.toContain("Couldn’t confirm");
});

it("drops the evidence when access is lost", () => {
  using card = mount(view({}, proof));
  card.setAccess({ connected: false });
  expect(card.text()).toBe("Reconnect to this host to check the request.");
});
