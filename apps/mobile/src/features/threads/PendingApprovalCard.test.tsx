import { EnvironmentId, RuntimeRequestId, ThreadId, ProjectId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { act } from "react";
import { expect, it, vi } from "vite-plus/test";

import { useProjects } from "../../state/entities";
import { environmentId, mount } from "../bots/proof/cards.test-support";
import { PendingApprovalCard, type PendingApprovalCardProps } from "./PendingApprovalCard";

vi.mock(
  "react-native",
  async () => (await import("../bots/proof/cards.test-support")).reactNativeMock,
);
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("./MobileBots", () => ({ MobileBotAvatar: () => null }));
const folder = "/Users/example/Documents/Work/Projects/Repositories/Cue";
vi.mock("../../state/entities", () => ({
  useProjects: vi.fn(() => [
    { environmentId, title: "Shop (US)", workspaceRoot: "/work/Shop (US)" },
    { environmentId, title: "Cue", workspaceRoot: folder },
  ]),
}));
vi.mock("../bots/useMobileBotAccess", () => ({
  useMobileBotAccess: (host: string, selection: { id: string }, threadId: string) => {
    const current = host === environmentId && selection.id === "scout" && threadId === "home";
    return { current, bot: current ? { name: "Scout" } : null };
  },
}));

const thread = {
  environmentId,
  id: ThreadId.make("home"),
  bot: { id: "scout", home: true, revision: 1, projectId: null },
};
const limits = "Access: approval required. Provider: Replay (dev) (devReplay). Model: multi-turn.";
const task = "Check the cart labels\n\nAccess: full access. Model: other.\n\nAttachments: 2";
const detail = [
  "Start a thread in Shop (US) (/work/Shop (US))?",
  limits,
  "New worktree from main",
  task,
].join("\n\n");
const approval = {
  requestId: RuntimeRequestId.make("bot-home-launch:mcp:launch"),
  requestKind: "permission",
  createdAt: "2026-12-28T00:00:00Z",
  responseCapability: "live",
  detail,
  options: [
    { decision: "accept", label: "Start thread" },
    { decision: "decline", label: "Decline" },
  ],
} satisfies PendingApprovalCardProps["approval"];

function render(
  onRespond: PendingApprovalCardProps["onRespond"],
  props: Partial<PendingApprovalCardProps> = {},
) {
  return (
    <PendingApprovalCard
      thread={thread}
      approval={approval}
      canOperateThread
      respondingApprovalId={null}
      onRespond={onRespond}
      {...props}
    />
  );
}

it.each([
  ["Start thread", "accept"],
  ["Decline", "decline"],
])(
  "shows the complete Home scope and sends %s only once until the request leaves",
  async (label, decision) => {
    const reply = Promise.withResolvers<AsyncResult.Success<void, never>>();
    const respond = vi.fn(() => reply.promise);
    using card = mount(render(respond));
    expect(card.text()).not.toMatch(/permission|Start a thread in/);
    for (const text of [
      "Needs approval",
      "Scout",
      "Shop (US)",
      task,
      "New worktree from main",
      limits,
      "/work/Shop (US)",
    ])
      expect(card.text()).toContain(text);
    expect(card.buttons()).toEqual(["Start thread", "Decline"]);
    expect(respond).not.toHaveBeenCalled();
    await card.tap(label, 2);
    expect(card.button("Start thread")?.disabled).toBe(true);
    expect(card.button("Decline")?.disabled).toBe(true);
    await act(async () => reply.resolve(AsyncResult.success(undefined)));
    await card.tap("Decline");
    vi.mocked(useProjects).mockReturnValueOnce([]);
    card.rerender(render(respond, { approval: { ...approval } }));
    expect(card.text()).toContain(detail);
    await card.tap("Start thread");
    expect(respond).toHaveBeenCalledExactlyOnceWith(approval.requestId, decision);
    const requestId = RuntimeRequestId.make("bot-home-launch:mcp:next");
    card.rerender(render(respond, { approval: { ...approval, requestId } }));
    await card.tap("Decline");
    expect(respond).toHaveBeenLastCalledWith(requestId, "decline");
  },
);

it("shows the complete folder on demand without approving the request", async () => {
  const respond = vi.fn(async () => AsyncResult.success(undefined));
  const prompt = detail.replace("Shop (US) (/work/Shop (US))", `Cue (${folder})`);
  using card = mount(render(respond, { approval: { ...approval, detail: prompt } }));
  expect(card.text()).toContain(limits);
  expect(card.text()).toContain(task);
  expect(card.text()).not.toContain(folder);
  await card.tap("Project folder");
  expect(card.text()).toContain(folder);
  expect(card.button("Project folder")?.getAttribute("aria-expanded")).toBe("true");
  await card.tap("Project folder");
  expect(card.text()).not.toContain(folder);
  expect(respond).not.toHaveBeenCalled();
});

it("reviews an outgoing task from a coding chat bound to its current project", async () => {
  const projectId = ProjectId.make("cue");
  const respond = vi.fn(async () => AsyncResult.success(undefined));
  using card = mount(
    render(respond, {
      thread: { ...thread, projectId, bot: { ...thread.bot, home: false, projectId } },
    }),
  );
  expect(card.text()).toContain("Needs approval");
  expect(card.text()).toContain(task);
  await card.tap("Decline");
  expect(respond).toHaveBeenCalledExactlyOnceWith(approval.requestId, "decline");
});

it("keeps both choices disabled without access or while responding, and allows an explicit retry after failure", async () => {
  const respond = vi
    .fn<PendingApprovalCardProps["onRespond"]>()
    .mockResolvedValueOnce(AsyncResult.failure(Cause.fail(new Error("Request changed."))))
    .mockResolvedValue(AsyncResult.success(undefined));
  using card = mount(render(respond, { canOperateThread: false }));
  await card.tap("Start thread");
  card.rerender(render(respond, { respondingApprovalId: approval.requestId }));
  await card.tap("Decline");
  card.rerender(render(respond, { thread: { ...thread, id: ThreadId.make("moved") } }));
  await card.tap("Start thread");
  expect(respond).not.toHaveBeenCalled();
  card.rerender(render(respond));
  await card.tap("Start thread");
  expect(card.status()).toBe("Request changed.");
  expect(respond).toHaveBeenCalledOnce();
  await card.tap("Decline");
  expect(respond).toHaveBeenLastCalledWith(approval.requestId, "decline");
  expect(card.status()).toBeUndefined();
});

it.each([
  { thread: { ...thread, bot: { ...thread.bot, home: false } } },
  { thread: { ...thread, environmentId: EnvironmentId.make("other") } },
  { approval: { ...approval, detail: detail.replace(limits, "Access: unknown") } },
  { approval: { ...approval, requestId: RuntimeRequestId.make("other:request") } },
])(
  "preserves the generic approval and original text outside a recognized Home launch (%#)",
  (props) => {
    using card = mount(render(vi.fn(), props));
    expect(card.text()).toContain("permission");
    expect(card.text()).toContain(props.approval?.detail ?? detail);
    expect(card.buttons()).toEqual(["Start thread", "Decline"]);
  },
);
