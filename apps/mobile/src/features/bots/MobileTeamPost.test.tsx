import { ProviderInstanceId, type TeamJob } from "@t3tools/contracts";
import { beforeEach, expect, it, vi } from "vite-plus/test";
import { environmentId, hostCommand, mount } from "./proof/cards.test-support";
import { serverEnvironment } from "../../state/server";
import { MobileTeamPost } from "./MobileTeamPost";

vi.mock("react-native", async () => (await import("./proof/cards.test-support")).reactNativeMock);
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../threads/MobileBots", () => ({ MobileBotBadge: () => null }));
vi.mock(
  "../../state/presentation",
  async () => (await import("./proof/cards.test-support")).presentationMock,
);
vi.mock("../../state/entities", () => ({
  useEnvironmentServerConfig: () => ({ environment: { capabilities: { botTeamReplies: true } } }),
}));
vi.mock("../../state/server", async () => ({
  serverEnvironment: {
    botsTeamAction: (await import("./proof/cards.test-support")).hostCommand("team"),
  },
}));

const { calls } = serverEnvironment.botsTeamAction as unknown as ReturnType<typeof hostCommand>;
const onRefresh = vi.fn();
const member = { id: "echo", revision: 1 };
const request = {
  id: "request",
  lead: { id: "loopy", revision: 1 },
  threadId: null,
  projectId: null,
  draft: false,
  briefs: [{ member, text: "Prepare a reply" }],
  model: {
    instanceId: ProviderInstanceId.make("local"),
    model: "Writer",
    destination: "a".repeat(64),
  },
};
const fingerprint = "b".repeat(64);
const draft = { revision: 2, text: "I’ll check the invitation.", discarded: false };
const envelope = {
  from: "me@example.test",
  to: "sam@example.test",
  subject: "Invitation",
  operation: "send" as const,
  key: "account",
  version: "1",
};
const job: TeamJob = {
  request,
  createdAt: "2026-12-31T11:00:00Z",
  phase: "completed",
  review: "A reply is ready.",
  plan: {
    leadName: "Loopy",
    host: "local",
    workspace: "c".repeat(64),
    fingerprint,
    projectTitle: null,
    sourceRevision: null,
    members: [{ ...member, name: "Echo", role: "Writer", kind: "bot", file: null }],
  },
  steps: [{ memberId: member.id, phase: "completed", result: "I can help." }],
  replyDraft: draft,
};
const card = (item: Parameters<typeof MobileTeamPost>[0]["item"]) => (
  <MobileTeamPost environmentId={environmentId} item={item} onRefresh={onRefresh} />
);
beforeEach(() => {
  onRefresh.mockClear();
  calls.length = 0;
});

it("discards only the reviewed draft once and restores the host’s latest revision", async () => {
  using view = mount(card(job));
  expect(view.text()).toContain(draft.text);
  await view.tap("Discard draft", 2);
  const base = { action: "reply", id: request.id, fingerprint };
  expect(calls.map((c) => c.input)).toEqual([
    { ...base, revision: 2, change: { type: "discard" } },
  ]);
  await calls[0]!.succeed({});
  expect(view.button("Discard draft")?.disabled).toBe(true);
  view.rerender(card({ ...job, replyDraft: { ...draft, revision: 3, discarded: true } }));
  expect(view.text()).not.toContain(draft.text);
  await view.tap("Restore draft");
  expect(calls[1]?.input).toEqual({ ...base, revision: 3, change: { type: "restore" } });
  await calls[1]!.refuse();
  expect(onRefresh).toHaveBeenCalledOnce();
  expect(view.text()).toContain("This request changed");
});

it("declines an outbound proposal without sending and never retries ambiguous delivery", async () => {
  const render = (state: "review" | "unknown" | "confirmed") =>
    card({ ...job, replyDraft: { ...draft, mail: { envelope, state } } });
  using view = mount(render("review"));
  expect(view.text()).toContain(envelope.to);
  await view.tap("Don’t send");
  expect(calls[0]?.input).toEqual({
    action: "reply",
    id: request.id,
    fingerprint,
    revision: 2,
    change: { type: "discard" },
  });
  await calls[0]!.refuse();
  for (const state of ["unknown", "confirmed"] as const) {
    view.rerender(render(state));
    expect(view.buttons()).toEqual(["Team"]);
    expect(view.text()).toContain(
      state === "unknown" ? "No confirmation. Check Gmail before trying again." : "Email sent.",
    );
    expect(view.text()).not.toContain(envelope.to);
  }
  expect(calls).toHaveLength(1);
});

it("leaves a newer Mac draft intact if an earlier tap is refused late", async () => {
  using view = mount(card(job));
  await view.tap("Discard draft");
  const next = { ...draft, revision: 3, text: "A later edit" };
  view.rerender(card({ ...job, replyDraft: next }));
  await calls[0]!.refuse();
  expect(onRefresh).toHaveBeenCalledOnce();
  expect(view.text()).toContain(next.text);
  expect(view.text()).not.toContain("This request changed");
  expect(view.button("Discard draft")?.disabled).toBe(false);
  expect(calls).toHaveLength(1);
});

it("drops expanded results and shows only Stop after losing access", async () => {
  using view = mount(card(job));
  await view.tap("Team");
  expect(view.text()).toContain("I can help.");
  view.rerender(
    card({ phase: "restricted", active: true, id: request.id, createdAt: job.createdAt }),
  );
  expect(view.text()).not.toContain("I can help.");
  expect(view.text()).not.toContain(draft.text);
  await view.tap("Stop all", 2);
  expect(calls.map((c) => c.input)).toEqual([{ action: "stop", id: request.id }]);
  await calls[0]!.succeed({});
});
