import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { EnvironmentId, ProjectId, RunId, RuntimeRequestId, ThreadId } from "@t3tools/contracts";
import { Atom, AtomRegistry } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vite-plus/test";

const fixture = vi.hoisted(() => ({
  openThread: vi.fn(),
  openPr: vi.fn(),
  requests: vi.fn(),
  access: vi.fn(),
}));

vi.mock("react-native", () => ({
  ActivityIndicator: () => null,
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pressable: ({ children, onPress }: { children: ReactNode; onPress: () => void }) => (
    <button type="button" onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../state/entities", () => ({
  useQuietThreadShell: ({ threadId }: { threadId: string }) => useAtomValue(shellAtom(threadId)),
  useProject: () => ({ title: "Loopy", workspaceRoot: "/project" }),
}));
vi.mock("../bots/useMobileBotAccess", () => ({
  useMobileBotAccess: fixture.access,
}));
vi.mock("../../state/threads", () => ({
  environmentThreadDetails: { pendingRequestsAtom: fixture.requests },
}));
vi.mock("../../state/use-thread-pr", () => ({
  useThreadPr: () => ({ number: 19, url: "https://github.com/example/app/pull/19" }),
}));
vi.mock("../../native/useOpenPullRequest", () => ({
  useNavigateToPullRequest: () => fixture.openPr,
}));
vi.mock("./useOpenLinkedThread", () => ({
  useOpenLinkedThread: () => fixture.openThread,
}));

import { CreatedThreadSummary } from "./BotProjectThreadCard";

const environmentId = EnvironmentId.make("host");
const projectId = ProjectId.make("app");
const threadId = ThreadId.make("home");
const targetThreadId = ThreadId.make("target");
const requestId = RuntimeRequestId.make("question");
const target = { environmentId, threadId: targetThreadId };
const shell = { environmentId, projectId, title: "Fix the sidebar", deletedAt: null };

const shellAtom = Atom.family((_threadId: string) => Atom.make<unknown>(null));
function renderCard({
  home = true,
  sourceProject = projectId,
  outcome,
  launched = { ...shell, runtime: { status: "running" } },
}: {
  readonly home?: boolean;
  readonly sourceProject?: ProjectId;
  readonly outcome?: "completed" | "failed";
  readonly launched?: object;
} = {}) {
  const container = document.createElement("div");
  const registry = AtomRegistry.make();
  registry.set(shellAtom(threadId), {
    id: threadId,
    projectId: sourceProject,
    bot: { home, projectId: home ? null : sourceProject },
  });
  registry.set(shellAtom(targetThreadId), launched);
  const root = createRoot(container);
  act(() =>
    root.render(
      <RegistryContext value={registry}>
        <CreatedThreadSummary
          environmentId={environmentId}
          item={{
            threadId,
            targetThreadId,
            targetRunId: RunId.make("first"),
            title: "Original title",
          }}
          outcome={outcome}
        >
          Ordinary row
        </CreatedThreadSummary>
      </RegistryContext>,
    ),
  );
  return {
    container,
    update: (next: object) => act(() => registry.set(shellAtom(targetThreadId), next)),
    [Symbol.dispose]() {
      act(() => root.unmount());
      registry.dispose();
    },
  };
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  fixture.access.mockReturnValue({ current: true, scratchWorkspaceRoot: "/scratch" });
  return () => {
    vi.unstubAllGlobals();
  };
});

it("links to the project thread and the PR on the target project, and reflects completion", () => {
  using card = renderCard();
  expect(card.container.textContent).toContain("Fix the sidebar");
  expect(card.container.textContent).toContain("Working");
  expect(card.container.textContent).toContain("Loopy");
  const [thread, openCode, pr] = card.container.querySelectorAll("button");
  expect(openCode?.textContent).toBe("Open in Code");
  act(() => openCode!.click());
  expect(fixture.openThread).toHaveBeenCalledExactlyOnceWith(target);
  act(() => thread!.click());
  act(() => pr!.click());
  expect(fixture.openThread).toHaveBeenCalledWith(target);
  expect(fixture.openPr).toHaveBeenCalledWith("https://github.com/example/app/pull/19", {
    environmentId,
    projectId,
  });
  card.update({ ...shell, runtime: { status: "completed" } });
  expect(card.container.textContent).toContain("Done");
  expect(fixture.requests).not.toHaveBeenCalled();
});

it("shows only the current public approval and never subscribes for a private request", () => {
  fixture.requests.mockReturnValue(
    Atom.make({
      userInputs: [],
      approvals: [
        { requestId: "old", reason: "Old question" },
        { requestId, reason: "Install dependencies?" },
      ],
    }),
  );
  const waiting = (userOnly: boolean) => ({
    ...shell,
    hasPendingApprovals: true,
    source: { pendingRuntimeRequest: { id: requestId, userOnly } },
  });
  using card = renderCard({ launched: waiting(true) });
  expect(card.container.textContent).toContain("Needs approval");
  expect(card.container.textContent).not.toContain("Install dependencies?");
  expect(fixture.requests).not.toHaveBeenCalled();
  card.update(waiting(false));
  expect(fixture.requests).toHaveBeenCalledWith(target);
  expect(card.container.textContent).toContain("Install dependencies?");
  expect(card.container.textContent).not.toContain("Old question");
});

it("shows the linked result for a job in another project", () => {
  using card = renderCard({ home: false, sourceProject: ProjectId.make("other") });
  expect(card.container.textContent).toContain("Fix the sidebar");
  expect(card.container.textContent).toContain("Open in Code");
});

it("keeps a bot's ordinary project conversations on the standard row", () => {
  using card = renderCard({ home: false });
  expect(card.container.textContent).toBe("Ordinary row");
  expect(card.container.querySelector("button")).toBeNull();
});

it.each([
  ["completed", "Done"],
  ["failed", "Failed"],
  [undefined, "Ready"],
] as const)(
  "limits the %s launch to its own outcome after the project moves on",
  (outcome, label) => {
    using card = renderCard({
      outcome,
      launched: {
        ...shell,
        hasPendingUserInput: true,
        source: { latestRunId: "second", pendingRuntimeRequest: { id: requestId } },
        runtime: { status: "failed", lastError: "New error" },
      },
    });
    expect(card.container.textContent).toContain(label);
    expect(card.container.textContent).toContain("Open in Code");
    expect(card.container.textContent).not.toMatch(/New error|#19|Needs your answer/);
    expect(fixture.requests).not.toHaveBeenCalled();
  },
);
it.each(["archived", "removed", "moved", "scratch"] as const)(
  "withholds the %s launch and link",
  (reason) => {
    fixture.access.mockReturnValue({
      current: reason !== "moved",
      scratchWorkspaceRoot: reason === "scratch" ? "/project" : "/scratch",
    });
    using card = renderCard({
      outcome: "completed",
      launched: {
        ...shell,
        archivedAt: reason === "archived" ? 1 : null,
        deletedAt: reason === "removed" ? 1 : null,
      },
    });
    expect(card.container.textContent).toBe("Project thread unavailable");
    expect(card.container.querySelector("button")).toBeNull();
  },
);
