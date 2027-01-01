import {
  EnvironmentId,
  NodeId,
  ProjectId,
  RunId,
  ThreadId,
  assignmentChatKey,
} from "@t3tools/contracts";
import { assignmentTarget } from "@t3tools/client-runtime/assignment-chat";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";
import { MobileSideChatSheet, SideChatButton } from "./MobileSideChat";

const state = vi.hoisted(() => ({ feed: vi.fn(), live: true, allowed: true, supported: true }));
vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({}) }));
vi.mock("./SideReview", () => ({}));
vi.mock("./SideComposer", () => ({}));
vi.mock("react-native-keyboard-controller", () => ({}));
vi.mock("react-native-safe-area-context", () => ({}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/ScreenContent", () => ({
  ScreenContent: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("../../components/ui/useBarInset", () => ({}));
vi.mock("../../components/ui/SheetHeader", () => ({ SheetHeader: () => null }));
vi.mock("../../components/ui/IconButton", () => ({
  IconButton: ({
    accessibilityLabel,
    disabled,
  }: {
    accessibilityLabel: string;
    disabled: boolean;
  }) => (
    <button type="button" disabled={disabled}>
      {accessibilityLabel}
    </button>
  ),
}));
vi.mock("../threads/MobileBots", () => ({}));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: {} }));
vi.mock("../../state/entities", () => ({
  useEnvironmentServerConfig: () => ({
    environment: { capabilities: { botSideChats: state.supported } },
  }),
  useQuietThreadShell: () => ({ id: "parent", bot: { id: "bolt" }, projectId: "cue" }),
}));
vi.mock("../../state/query", () => ({ useEnvironmentQuery: () => ({ isPending: true }) }));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    botsSideFeed: state.feed,
    botsSidePost: { permissionAtom: () => state.allowed },
  },
}));
vi.mock("../../state/shell", () => ({
  environmentShell: { statusAtom: () => (state.live ? "live" : "offline") },
}));
vi.mock("../../state/threads", () => ({
  environmentThreadDetails: { threadAtom: () => ({ projection: { subagents: [task] } }) },
}));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: (value: unknown, select?: (input: unknown) => unknown) =>
    select ? select(value) : value,
}));
const task = {
  threadId: ThreadId.make("parent"),
  id: NodeId.make("worker"),
  runId: RunId.make("run"),
  origin: "app_owned",
  childThreadId: ThreadId.make("scout"),
  botAssignment: {
    lead: { id: "bolt", revision: 1 },
    member: { id: "scout", revision: 2, name: "Scout", role: "Tester" },
    projectId: ProjectId.make("cue"),
    sourceRevision: "c".repeat(40),
    automatic: true,
  },
} as const;
const target = assignmentTarget(task)!;
const environmentId = EnvironmentId.make("host");
function render(assignmentKey = assignmentChatKey(target)) {
  return renderToStaticMarkup(
    <MobileSideChatSheet
      route={{
        params: {
          environmentId,
          threadId: task.threadId,
          taskId: task.id,
          assignmentKey,
        },
      }}
    />,
  );
}

it("opens only the same assignment on an online host with side chat access", () => {
  render();
  expect(state.feed).toHaveBeenCalledWith({ environmentId, input: target });
  state.feed.mockClear();
  render(
    assignmentChatKey({
      ...target,
      assignment: { ...target.assignment, lead: { id: "loopy", revision: 1 } },
    }),
  );
  render(
    assignmentChatKey({
      ...target,
      assignment: { ...target.assignment, member: { ...task.botAssignment.member, revision: 1 } },
    }),
  );
  render(assignmentChatKey({ ...target, runId: RunId.make("old") }));
  state.live = false;
  expect(render()).toContain("Offline");
  state.live = true;
  state.allowed = false;
  render();
  state.allowed = true;
  state.supported = false;
  render();
  state.supported = true;
  expect(state.feed).not.toHaveBeenCalled();
});

it("distinguishes the same worker’s assignments and disables offline chat entry", () => {
  const entry = (title: string) =>
    renderToStaticMarkup(
      <SideChatButton environmentId={environmentId} task={{ ...task, title }} />,
    );
  const elsewhere = { ...task.botAssignment, projectId: ProjectId.make("elsewhere") };
  expect(
    renderToStaticMarkup(
      <SideChatButton
        environmentId={environmentId}
        task={{ ...task, title: "Wrong project", botAssignment: elsewhere }}
      />,
    ),
  ).toBe("");
  expect(entry("First check")).toContain("Side chat with Scout · First check");
  expect(entry("Follow-up")).toContain("Side chat with Scout · Follow-up");
  state.live = false;
  expect(entry("First check")).toContain("disabled");
  expect(entry("First check")).toContain("Offline");
  state.live = true;
  state.supported = false;
  expect(entry("First check")).toBe("");
  state.supported = true;
});
