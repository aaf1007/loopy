import { RegistryContext } from "@effect/atom-react";
import {
  EnvironmentId,
  NodeId,
  ProjectId,
  ThreadId,
  RunId,
  type AssignmentChat,
} from "@t3tools/contracts";
import { Atom, AtomRegistry } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { SideComposer } from "./SideComposer";

const rpc = vi.hoisted(() => ({ post: vi.fn(), check: vi.fn(), resume: vi.fn(), sequence: 0 }));
type ButtonProps = { children?: ReactNode; disabled?: boolean; onPress: () => void };
function Button({ children, disabled, onPress }: ButtonProps) {
  return (
    <button type="button" disabled={disabled} onClick={onPress}>
      {children ?? "Send"}
    </button>
  );
}
vi.mock("react-native", () => ({
  Pressable: Button,
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/IconButton", () => ({ IconButton: Button }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  AppTextInput: ({
    value,
    onChangeText,
  }: {
    value: string;
    onChangeText: (value: string) => void;
  }) => <input value={value} onInput={(event) => onChangeText(event.currentTarget.value)} />,
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    botsResumeAssignment: { permissionAtom: () => Atom.make(true), call: rpc.resume },
    botsSideCheck: { permissionAtom: () => Atom.make(true), call: rpc.check },
    botsSidePost: { call: rpc.post },
  },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: ({ call }: { call: unknown }) => call,
}));
vi.mock("../../lib/uuid", () => ({ uuidv4: () => String(++rpc.sequence) }));
vi.mock("../threads/MobileBots", () => ({
  useMobileBots: () => ({
    isSuccess: true,
    data: {
      bots: [{ id: "bolt", name: "Bolt", enabled: true }],
      teammates: [{ id: "private", enabled: true, membership: { leadId: "bolt" } }],
    },
  }),
}));

const scout: AssignmentChat = {
  threadId: ThreadId.make("parent"),
  taskId: NodeId.make("scout"),
  childThreadId: ThreadId.make("child"),
  runId: RunId.make("lead"),
  assignment: {
    lead: { id: "bolt", revision: 1 },
    member: { id: "private", name: "Scout", role: "Tester", revision: 1 },
    projectId: ProjectId.make("cue"),
    automatic: true,
    sourceRevision: "a".repeat(40),
  },
};
it("keeps a stopped agent's draft local and retries one private question with the same id", async () => {
  const node = document.createElement("div");
  const root = createRoot(node);
  const registry = AtomRegistry.make();
  const render = (target = scout, host = "first") =>
    act(() =>
      root.render(
        <RegistryContext value={registry}>
          <SideComposer
            environmentId={EnvironmentId.make(host)}
            target={target}
            pausedRunId={RunId.make("paused")}
            feed={{ access: { mode: "progress", turn: null }, messages: [] }}
            onSend={() => {}}
          />
        </RegistryContext>,
      ),
    );
  const input = () => node.querySelector("input")!;
  const send = () =>
    Array.from(node.querySelectorAll("button")).find((btn) => btn.textContent === "Send")!;
  try {
    render();
    act(() => {
      input().value = "What did you see?";
      input().dispatchEvent(new Event("input", { bubbles: true }));
    });
    render({ ...scout, childThreadId: ThreadId.make("other") });
    expect(input().value).toBe("");
    render(scout, "second");
    expect(input().value).toBe("");
    render();
    expect(input().value).toBe("What did you see?");
    rpc.post.mockResolvedValueOnce({ _tag: "Failure" }).mockResolvedValueOnce({ _tag: "Success" });
    await act(async () => {
      const button = send();
      button.click();
      button.click();
    });
    expect(rpc.post).toHaveBeenCalledTimes(1);
    expect(node.textContent).toContain("Could not send message.");
    expect(input().value).toBe("What did you see?");
    await act(async () => send().click());
    expect(rpc.post.mock.calls[1]).toEqual(rpc.post.mock.calls[0]);
    expect(rpc.post).toHaveBeenCalledWith({
      environmentId: "first",
      input: {
        target: scout,
        input: { id: expect.any(String), action: "ask", text: "What did you see?" },
      },
    });
    expect(input().value).toBe("");
    expect(rpc.check).not.toHaveBeenCalled();
    expect(rpc.resume).not.toHaveBeenCalled();
    rpc.resume.mockResolvedValueOnce({ _tag: "Success" });
    const restart = Array.from(node.querySelectorAll("button")).find(
      (btn) => btn.textContent === "Resume",
    )!;
    await act(async () => {
      restart.click();
      restart.click();
    });
    expect(rpc.resume).toHaveBeenCalledExactlyOnceWith({
      environmentId: "first",
      input: { target: scout, pausedRunId: "paused" },
    });
    expect(rpc.post).toHaveBeenCalledTimes(2);
  } finally {
    act(() => root.unmount());
    registry.dispose();
  }
});
