import { ProjectId, RunId, ThreadId, type RepairItem } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { act } from "react";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import { environmentId, hostCommand, mount } from "./cards.test-support";

const asset = vi.hoisted(() => ({ current: {} as object }));
const loaded = { _tag: "Success", url: "https://host.example/one.png" };

vi.mock("react-native", async () => (await import("./cards.test-support")).reactNativeMock);
vi.mock("expo-image", async () => (await import("./cards.test-support")).expoImageMock);
vi.mock("../../../components/ui/AppSymbol", () => ({
  SymbolView: ({ name }: { name: string }) => <span aria-label={name} />,
}));
vi.mock("../../../components/ui/GlassSurface", () => ({ GlassSurface: () => null }));
vi.mock("../../threads/MobileBots", () => ({ MobileBotBadge: () => null }));
vi.mock("../../../state/presentation", async () => ({
  ...(await import("./cards.test-support")).presentationMock,
}));
vi.mock("../../../state/assets", () => ({
  useAssetUrlState: () => asset.current,
}));
vi.mock("../../../state/server", async () => ({
  serverEnvironment: {
    repairAction: (await import("./cards.test-support")).hostCommand("repair"),
    learnedCheckAction: (await import("./cards.test-support")).hostCommand("learning"),
  },
  environmentServerConfigsAtom: Atom.make(new Map()),
}));

import { serverEnvironment } from "../../../state/server";
import { MobileRepairCard } from "./MobileRepairCard";

const worker = ThreadId.make("repair-1");
const home = ThreadId.make("home");
type Job = Exclude<RepairItem["job"], { readonly phase: "restricted" }>;
const at = "2026-12-28T10:00:00.000Z";
const later = "2099-01-01T00:00:00.000Z";
const job = {
  id: "1b4e28ba-2fa1-41d2-883f-0016d3cca427",
  phase: "pending",
  origin: { kind: "home", id: "loopy", revision: 1 },
  projectId: ProjectId.make("app"),
  worker: null,
  modelSelection: { instanceId: "codex", model: "gpt" },
  task: "Fix the private total",
  screenshot: null,
  check: null,
  createdAt: at,
  expiresAt: later,
  projectTitle: "Storefront",
  workspaceRoot: "/private/storefront",
  workerName: "Bolt",
  baseSha: "a".repeat(40),
  worktreePath: null,
  before: null,
  threadId: null,
  runId: null,
} as unknown as Job;
const launched: Job = { ...job, phase: "launched", threadId: worker, runId: RunId.make("run") };
const check = { path: "cart.ts", expectation: "contains", text: ">= 5000" } as const;
const screenshot = {
  type: "image",
  id: "shot",
  name: "cart.png",
  mimeType: "image/png",
  sizeBytes: 12,
} as unknown as Job["screenshot"];

const { calls } = serverEnvironment.repairAction as unknown as ReturnType<typeof hostCommand>;
const handlers = { onOpenThread: vi.fn(), onReturn: vi.fn(), onRefresh: vi.fn() };
const view = (
  value: RepairItem["job"],
  status: RepairItem["status"] = null,
  threadId: ThreadId | null = home,
) => (
  <MobileRepairCard
    environmentId={environmentId}
    label="Studio Mac"
    item={{ job: value, status }}
    threadId={threadId}
    {...handlers}
  />
);

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  asset.current = loaded;
});

it("shows the scope of a proposal in a chat with no thread yet, and offers no worker", () => {
  using card = mount(view(job, null, null));
  expect(card.text()).toContain("Fix the private total");
  expect(card.text()).toContain("Studio Mac · codex · gpt");
  expect(card.buttons()).toEqual(["Scope and worktree", "Approve once", "Decline"]);
});

it("approves without opening the worker", async () => {
  using card = mount(view(job));
  await card.tap("Approve once");
  expect(calls.map(({ input }) => input)).toEqual([{ action: "approve", id: job.id }]);
  expect(card.button("Decline")!.disabled).toBe(true);
  await calls[0]!.succeed({ id: job.id });
  expect(handlers.onOpenThread).not.toHaveBeenCalled();
});

it("flags the same decisions as the sidebar and clears the warning when work resumes", () => {
  using card = mount(view(job));
  expect(card.labels()).toContain("exclamationmark.triangle");
  card.rerender(view(launched, "waiting"));
  expect(card.labels()).toContain("exclamationmark.triangle");
  card.rerender(view(launched, "running"));
  expect(card.labels()).not.toContain("exclamationmark.triangle");
  card.rerender(view(launched, "failed"));
  expect(card.labels()).toContain("exclamationmark.triangle");
});

it("keeps Stop in place as the worker thread arrives", () => {
  using card = mount(view({ ...job, phase: "starting" }));
  expect(card.buttons()).toEqual(["Scope and worktree", "Stop"]);
  card.rerender(view(launched, "running"));
  expect(card.buttons()).toEqual(["Scope and worktree", "Stop", "Open in Code"]);
});

it("lets the host's running state enable Stop even before the approval reply arrives", async () => {
  using card = mount(view(job));
  await card.tap("Approve once");
  card.rerender(view(launched, "running"));
  expect(card.button("Stop")?.disabled).toBe(false);
  await card.tap("Stop");
  expect(calls[1]?.input).toEqual({ action: "stop", id: job.id });
  await calls[1]!.refuse();
  await calls[0]!.succeed({});
  expect(card.text()).toContain("confirm Stop");
});

it("withdraws approval at the deadline before the host says so", () => {
  vi.useFakeTimers({ now: Date.parse(at) });
  try {
    using card = mount(view({ ...job, expiresAt: "2026-12-28T10:10:00.000Z" }));
    expect(card.button("Approve once")).toBeDefined();
    act(() => void vi.advanceTimersByTime(10 * 60_000));
    expect(card.text()).toContain("Approval expired");
    expect(card.buttons()).toEqual(["Scope and worktree", "Dismiss"]);
  } finally {
    vi.useRealTimers();
  }
});

it("holds approval until the attached screenshot is visible", () => {
  using card = mount(view({ ...job, screenshot }));
  expect(card.button("Approve once")!.disabled).toBe(true);
  act(() => void card.image("Screenshot")!.dispatchEvent(new Event("load")));
  expect(card.button("Approve once")!.disabled).toBe(false);

  asset.current = { _tag: "Failure", reason: "failed" };
  card.rerender(view({ ...job, screenshot }));
  expect(card.text()).toContain("Screenshot unavailable");
  expect(card.button("Approve once")!.disabled).toBe(true);

  asset.current = loaded;
  card.rerender(view({ ...job, screenshot }));
  expect(card.button("Approve once")!.disabled).toBe(false);
  act(() => void card.image("Screenshot")!.dispatchEvent(new Event("error")));
  expect(card.text()).toContain("Screenshot unavailable");
  expect(card.button("Approve once")!.disabled).toBe(true);
});

it("asks for the current result after another device decides first, and shows what they chose", async () => {
  using card = mount(view(job));
  await card.tap("Approve once");
  await calls[0]!.refuse();
  expect(card.text()).toContain("This request changed or is no longer available.");
  expect(handlers.onRefresh).toHaveBeenCalledOnce();
  expect(card.text()).not.toContain("Approved on");
  card.rerender(view({ ...launched, approvedByDevice: "desktop" }, "running"));
  expect(card.text()).toContain("Approved on desktop");
  expect(card.text()).not.toContain("This request changed");
  card.rerender(view({ phase: "restricted", id: job.id, createdAt: job.createdAt }, null));
  expect(card.text()).not.toContain("This request changed");
  expect(card.button("Approve once")).toBeUndefined();
  expect(card.button("Stop")).toBeDefined();
});

it.each([{ connected: false }, { allowed: false }])(
  "drops the task and every action when access is lost: %o",
  (access) => {
    using card = mount(view(launched, "running"));
    card.setAccess(access);
    expect(card.text()).toBe("Reconnect to this host to check the request.");
    expect(card.buttons()).toEqual([]);
  },
);

it.each([
  ["worker", "worker chat"],
  ["access", "project access"],
] as const)(
  "rechecks a hidden %s result without stopping the worker",
  async (hiddenResult, reason) => {
    using card = mount(view({ phase: "restricted", id: job.id, createdAt: at, hiddenResult }));
    expect(card.buttons()).toEqual(["Check again"]);
    expect(card.text()).toContain(reason);
    expect(card.text()).not.toContain("private");
    await card.tap("Check again");
    expect(handlers.onRefresh).toHaveBeenCalledOnce();
    expect(calls).toHaveLength(0);
  },
);

it.each(["running", "waiting"] as const)(
  "offers only Stop for a restricted %s worker",
  async (status) => {
    using card = mount(view(launched, "running"));
    card.rerender(
      <MobileRepairCard
        environmentId={environmentId}
        label="Studio Mac"
        item={{ job: { phase: "restricted", id: job.id, createdAt: at }, status }}
        threadId={home}
        {...handlers}
      />,
    );
    expect(card.buttons()).toEqual(["Stop"]);
    expect(card.text()).not.toContain("private");
    expect(card.text().includes("Waiting for you")).toBe(status === "waiting");
    await card.tap("Stop");
    await calls[0]!.refuse();
    expect(card.text()).toContain("Couldn’t confirm Stop.");
    expect(card.button("Stop")!.disabled).toBe(false);
  },
);

it("keeps run completion, an old file check and a current file check apart", () => {
  const observation = { revision: "b".repeat(64), passed: true, checkedAt: at };
  using card = mount(view(launched, "completed"));
  expect(card.status()).toBe("Run complete");
  expect(card.text()).not.toContain("File check");
  expect(card.button("Check file")).toBeUndefined();

  card.rerender(view({ ...launched, check }, "completed"));
  expect(card.status()).toBe("Run complete");
  expect(card.text()).toContain("File check failed on the starting commit.");
  expect(card.button("Check file")).toBeDefined();

  card.rerender(view({ ...launched, check, lastCheck: observation }, "running"));
  expect(card.status()).toBe("Working");
  expect(card.text()).toContain("File check passed at");

  card.rerender(view({ ...launched, check, lastCheck: observation }, "completed"));
  expect(card.status()).toBe("File check passed");
  card.rerender(
    view({ ...launched, check, lastCheck: { ...observation, passed: false } }, "completed"),
  );
  expect(card.status()).toBe("File check failed");
});

it("only keeps the displayed pass on a host with learning enabled", async () => {
  const lastCheck = { revision: "a".repeat(64), checkedAt: at, passed: true };
  const checked = { ...launched, check, lastCheck };
  using card = mount(view(checked, "completed"));
  expect(card.button("Keep locally")).toBeUndefined();
  await card.setAccess({ learning: true });
  await card.tap("Keep locally");
  expect(calls.map((c) => c.input)).toEqual([
    { action: "keep", id: checked.id, tested: lastCheck },
  ]);
  await calls[0]!.refuse();
  expect(handlers.onRefresh).toHaveBeenCalledTimes(1);
  card.rerender(view({ ...checked, lastCheck: { ...lastCheck, passed: false } }, "completed"));
  expect(card.button("Keep locally")).toBeUndefined();
  card.rerender(view({ ...checked, kept: lastCheck }, "completed"));
  expect(card.status()).toBe("File check passed · Kept locally");
  expect(card.button("Keep locally")).toBeUndefined();
});

it("offers the way back, not Dismiss, inside the worker", () => {
  using card = mount(view(launched, "completed", worker));
  expect(card.buttons()).toEqual(["Scope and worktree", "Back to chat"]);
  expect(card.text()).not.toContain(job.task);
});
