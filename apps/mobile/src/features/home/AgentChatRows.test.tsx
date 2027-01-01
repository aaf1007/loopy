import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Pressable: (props: {
    accessibilityLabel?: string;
    accessibilityState?: { selected: boolean };
    children: ReactNode;
    onPress: () => void;
  }) => (
    <button
      aria-label={props.accessibilityLabel}
      aria-pressed={props.accessibilityState?.selected}
      onClick={props.onPress}
    >
      {props.children}
    </button>
  ),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: ({ name }: { name: string }) => <i data-icon={name} />,
}));

import { scopedThreadKey } from "../../lib/scopedEntities";
import { makeThreadShellFixture } from "../../test-fixtures";
import { AgentChatRows } from "./AgentChatRows";
import { agentProjectChats } from "./agentProjectChats";

it("keeps a selected older chat in reach, distinguishes a draft and starts only from New chat", () => {
  const environmentId = EnvironmentId.make("mac");
  const projectId = ProjectId.make("cue");
  const bot = { id: "bolt", home: false, projectId, revision: 1 };
  const project = {
    environmentId,
    id: projectId,
    title: "Cue",
    workspaceRoot: "/one/cue",
    archivedAt: null,
  };
  const threads = Array.from({ length: 7 }, (_, n) =>
    makeThreadShellFixture({
      environmentId,
      projectId,
      bot,
      id: ThreadId.make(String(n)),
      title: `Export ${n}`,
      updatedAt: `2026-01-0${n + 1}T00:00:00Z`,
    }),
  );
  const chats = agentProjectChats(
    {
      projects: [project],
      threads,
      pendingTasks: [
        {
          kind: "draft",
          key: "draft:one",
          draftKey: "one",
          title: "Timeline",
          environmentId,
          projectId,
          projectTitle: undefined,
          projectCwd: undefined,
          createdAt: "2026-02-01T00:00:00Z",
          draft: { text: "Timeline", attachments: [], bot },
        },
      ],
    },
    environmentId,
    null,
  ).forAgent("bolt");
  const open = vi.fn(),
    showAll = vi.fn(),
    start = vi.fn();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    act(() =>
      root.render(
        <AgentChatRows
          chats={chats}
          current={scopedThreadKey(environmentId, ThreadId.make("0"))}
          repeated={new Set(["Cue"])}
          agentName="Bolt"
          hasHome={false}
          open={open}
          showAll={showAll}
          start={start}
        />,
      ),
    );
    const buttons = [...container.querySelectorAll("button")];
    const draft = buttons.find((b) => b.getAttribute("aria-label") === "Timeline, /one/cue, Draft");
    expect(draft?.querySelector('[data-icon="pencil"]')).toBeTruthy();
    expect(container.querySelector('[aria-pressed="true"]')?.textContent).toBe("Export 0/one/cue");
    expect(container.querySelectorAll("[aria-pressed]")).toHaveLength(6);
    act(() => draft!.click());
    expect(open).toHaveBeenCalledWith(chats[0]);
    act(() => buttons.find((b) => b.textContent === "Show more")!.click());
    expect(showAll).toHaveBeenCalledOnce();
    expect(start).not.toHaveBeenCalled();
    act(() => buttons.find((b) => b.getAttribute("aria-label") === "New chat with Bolt")!.click());
    expect(start).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
