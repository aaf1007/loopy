import { ThreadId, type FixOrigin } from "@t3tools/contracts";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import { environmentId, hostCommand, mount } from "./cards.test-support";

vi.mock("react-native", async () => (await import("./cards.test-support")).reactNativeMock);
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../threads/MobileBots", () => ({ MobileBotBadge: () => null }));
vi.mock("../../../state/presentation", async () => ({
  ...(await import("./cards.test-support")).presentationMock,
}));

import { WorkerLink } from "./CardParts";
import { useHostAction, useHostReady } from "./useHostAction";

const command = hostCommand("approve");
const onRefresh = vi.fn();

function Approve() {
  const ready = useHostReady(environmentId, command);
  const { run, pending } = useHostAction(environmentId, command, onRefresh);
  return (
    <button type="button" disabled={!ready || pending} onClick={() => void run("job")}>
      Approve
    </button>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  command.calls.length = 0;
});

it("sends one request for a double tap and unlocks once the host answers", async () => {
  using card = mount(<Approve />);
  await card.tap("Approve", 2);
  expect(command.calls.map(({ input }) => input)).toEqual(["job"]);
  expect(card.button("Approve")!.disabled).toBe(true);
  await command.calls[0]!.succeed({});
  expect(card.button("Approve")!.disabled).toBe(false);
  expect(onRefresh).not.toHaveBeenCalled();
});

it("asks for the current result after a refusal and does not resend", async () => {
  using card = mount(<Approve />);
  await card.tap("Approve");
  await command.calls[0]!.refuse();
  expect(onRefresh).toHaveBeenCalledOnce();
  expect(command.calls).toHaveLength(1);
});

it.each([{ connected: false }, { allowed: false }])("sends nothing with %o", async (access) => {
  using card = mount(<Approve />);
  card.setAccess(access);
  await card.tap("Approve");
  expect(command.calls).toEqual([]);
});

const worker = ThreadId.make("worker");
const home: FixOrigin = { kind: "home", id: "loopy", revision: 1 };
it.each([
  [home, "Back to chat"],
  [{ kind: "thread", threadId: ThreadId.make("chat"), leadRevision: null }, "Back to chat"],
  [{ kind: "thread", threadId: ThreadId.make("lead"), leadRevision: 2 }, "Back to Lead"],
  [{ kind: "draft", draftId: "draft" }, "Back to draft"],
] satisfies Array<[FixOrigin, string]>)("links %o to its worker and back", async (origin, back) => {
  const onOpenThread = vi.fn();
  const onReturn = vi.fn();
  const link = (here: boolean) => (
    <WorkerLink {...{ here, origin, worker, onOpenThread, onReturn }} />
  );
  using card = mount(link(false));
  await card.tap("Open in Code");
  expect(onOpenThread).toHaveBeenCalledExactlyOnceWith(worker);
  card.rerender(link(true));
  expect(card.buttons()).toEqual([back]);
  await card.tap(back);
  expect(onReturn).toHaveBeenCalledOnce();
});

it("names the exact Home when its owning bot is still available", async () => {
  const onReturn = vi.fn();
  using card = mount(
    <WorkerLink
      here
      origin={home}
      worker={worker}
      onReturn={onReturn}
      onOpenThread={vi.fn()}
      homeName="Loopy"
    />,
  );
  await card.tap("Back to Loopy");
  expect(onReturn).toHaveBeenCalledOnce();
});
