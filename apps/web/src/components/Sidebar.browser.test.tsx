import "@fontsource-variable/inter";
import "@fontsource-variable/inter";
import appCss from "../index.css?inline";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import type { EnvironmentServerConfig } from "@t3tools/client-runtime/connection";
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { projectProfileFixtures } from "@t3tools/client-runtime/state/project-profile-fixtures";
import { asLaunchingThread } from "@t3tools/client-runtime/state/thread-inbox";
import * as ThreadUndo from "@t3tools/client-runtime/state/thread-undo";
import { useThreadSearch } from "../state/queries";
import { olderSettledThreads } from "../state/threads";
import { useThreadSelectionStore } from "../threadSelectionStore";
import { PROJECT_PROFILES_KEY, readProjectProfileWindow } from "../projectProfileStorage";
import * as shelfHooks from "../state/olderSettledShelf";
import { createWorkspaceFocusController, workspaceAreaProps } from "../lib/workspaceFocus";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentId,
  type LocalApi,
  ProjectId,
  ThreadId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { Atom, AsyncResult } from "effect/reactivity";
import { vcsEnvironment } from "../state/vcs";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, fakeTimers, render } from "../../test/render";
import { openCommandPalette } from "../commandPaletteBus";
import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import { makeThreadFixture } from "../test-fixtures";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { useScratchProject } from "../hooks/useScratchProject";
import { useNowMinute } from "../hooks/useNowMinute";
import { __setClientSettingsForTests, getClientSettings } from "../hooks/useSettings";
import { useThreadRouteTarget } from "../hooks/useThreadRouteTarget";
import { settleAndAdvance } from "../settleAndAdvance";
import {
  readEnvironmentServerConfigLoaded,
  readThreadShell,
  useDelegatedUnderParent,
  useProjects,
  useQuietThreadShells,
  useServerConfigs,
} from "../state/entities";
import { useConnectedEnvironmentIds, usePrimaryEnvironmentId } from "../state/environments";
import { readEnvironmentScope, useEnvironmentScope } from "../state/session";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { useTerminalUiStateStore } from "../terminalUiStateStore";
import { useUiStateStore } from "../uiStateStore";
import { readLocalApi } from "../localApi";
import type { Project } from "../types";
import Sidebar from "./Sidebar";
import { THREAD_JUMP_HINT_SHOW_DELAY_MS } from "./Sidebar.logic";
import { SortableThreadRow } from "./sidebar/SidebarThreadRow";
import { SidebarProvider } from "./ui/sidebar";
import { resolveThreadSidebarMinimumWidth } from "./threadSidebarWidth";

vi.mock(import("../state/olderSettledShelf"), async (original) => {
  const actual = await original();
  return { ...actual, useOlderSettledShelf: vi.fn(actual.useOlderSettledShelf) };
});
vi.mock("../state/entities", { spy: true });
vi.mock("../state/queries", { spy: true });
vi.mock("../state/environments", { spy: true });
vi.mock("../hooks/useHandleNewThread", { spy: true });
vi.mock("../hooks/useScratchProject", { spy: true });
vi.mock("../hooks/useNowMinute", { spy: true });
vi.mock("../hooks/useThreadRouteTarget", { spy: true });
vi.mock("./sidebar/SidebarThreadRow", { spy: true });
vi.mock("../state/session", { spy: true });
vi.mock("../state/use-orchestration-command", { spy: true });
vi.mock("../localApi", { spy: true });
vi.mock(import("../state/server"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@t3tools/shared/keybindings");
  // The desktop defaults: holding Mod alone already matches a thread jump.
  const keybindings = compileResolvedKeybindingsConfig([
    { key: "mod+1", command: "thread.jump.1" },
    { key: "mod+2", command: "thread.jump.2" },
    { key: "mod+shift+[", command: "thread.previous" },
    { key: "mod+shift+]", command: "thread.next" },
  ]);
  return { ...(await original()), primaryServerKeybindingsAtom: Atom.make(keybindings) };
});
vi.mock("../commandPaletteBus", () => ({
  openCommandPalette: vi.fn(),
  isCommandPaletteOpen: () => false,
}));
vi.mock("./sidebar/SidebarChrome", () => ({
  SidebarChromeHeader: () => null,
  SidebarChromeFooter: () => null,
}));

function emptyDrafts(): Disposable {
  // Drafts persisted by other browser files would take the first numbered sidebar rows.
  const previous = useComposerDraftStore.getState();
  useComposerDraftStore.setState(useComposerDraftStore.getInitialState(), true);
  return { [Symbol.dispose]: () => useComposerDraftStore.setState(previous, true) };
}

function project(id: string): Project {
  return {
    id: ProjectId.make(id),
    environmentId: EnvironmentId.make("local"),
    title: id,
    workspaceRoot: `/projects/${id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    scripts: [],
  };
}

describe("sidebar header new thread", () => {
  it.each([
    { mode: "normal", count: 2, shift: false, picker: true },
    { mode: "boring", count: 2, shift: false, picker: true },
    { mode: "boring", count: 2, shift: true, picker: false },
    { mode: "boring", count: 1, shift: false, picker: false },
  ] as const)("$mode sidebar, $count projects, shift=$shift: picker=$picker", async (scenario) => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      boringSidebarEnabled: scenario.mode === "boring",
    });
    const projects = [project("active"), project("idle")].slice(0, scenario.count);
    const currentProjectRef = {
      environmentId: projects[0]!.environmentId,
      projectId: projects[0]!.id,
    };
    const startThread = vi.fn().mockResolvedValue(null);
    vi.mocked(useProjects).mockReturnValue(projects);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: currentProjectRef,
      defaultProjectFallbackReady: true,
      handleNewThread: startThread,
      routeDraftId: null,
      routeThreadRef: null,
    });
    vi.mocked(openCommandPalette).mockClear();
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "New thread", exact: true }), {
      modifiers: scenario.shift ? ["Shift"] : [],
    });

    if (scenario.picker) {
      expect(openCommandPalette).toHaveBeenCalledExactlyOnceWith({ open: "new-thread-in" });
      expect(startThread).not.toHaveBeenCalled();
    } else {
      expect(openCommandPalette).not.toHaveBeenCalled();
      expect(startThread).toHaveBeenCalledExactlyOnceWith(currentProjectRef);
    }
  });
});

// regression: #41549 a grouped project's folder New thread went to the primary copy
describe("sidebar project folder new thread", () => {
  it("starts in the copy of the viewed thread, as the new-thread shortcut does", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: true });
    const primary = EnvironmentId.make("local");
    const dev1 = EnvironmentId.make("dev1");
    const repositoryIdentity = {
      canonicalKey: "github.com/acme/demo-repo",
      locator: {
        source: "git-remote" as const,
        remoteName: "origin",
        remoteUrl: "https://github.com/acme/demo-repo.git",
      },
      displayName: "acme/demo-repo",
    };
    const primaryCopy = { ...project("demo-primary"), repositoryIdentity };
    const dev1Copy = {
      ...project("demo-dev1"),
      environmentId: dev1,
      repositoryIdentity,
    };
    vi.mocked(usePrimaryEnvironmentId).mockReturnValue(primary);
    vi.mocked(useConnectedEnvironmentIds).mockReturnValue([primary, dev1]);
    vi.mocked(useProjects).mockReturnValue([primaryCopy, dev1Copy]);
    const dev1Thread = makeThreadFixture({
      environmentId: dev1,
      id: ThreadId.make("dev1-thread"),
      projectId: dev1Copy.id,
      title: "dev1 work",
    });
    vi.mocked(useQuietThreadShells).mockReturnValue([dev1Thread]);
    const threadRef = scopeThreadRef(dev1, dev1Thread.id);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef });
    const dev1ProjectRef = scopeProjectRef(dev1, dev1Copy.id);
    const startThread = vi.fn().mockResolvedValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: dev1Thread,
      defaultProjectRef: dev1ProjectRef,
      defaultProjectFallbackReady: true,
      handleNewThread: startThread,
      routeDraftId: null,
      routeThreadRef: threadRef,
    });

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "New thread in acme/demo-repo" }));

    expect(startThread).toHaveBeenCalledExactlyOnceWith(dev1ProjectRef);
  });
});

// regression: #38623 unsent drafts are listed above threads but mod+1..9 skipped them
describe("sidebar numbered jumps", () => {
  it("numbers the unsent draft at the top before the threads below it", async () => {
    using _drafts = emptyDrafts();
    const initial = useComposerDraftStore.getState();
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: false });
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    const web = project("web");
    vi.mocked(useProjects).mockReturnValue([web]);
    const thread = threadShell(web.id, 0);
    vi.mocked(useQuietThreadShells).mockReturnValue([thread]);
    const threadRef = scopeThreadRef(thread.environmentId, thread.id);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: null,
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn(),
      routeDraftId: null,
      routeThreadRef: threadRef,
    });
    const draftId = DraftId.make("unsent-draft");
    initial.setProjectDraftThreadId(scopeProjectRef(web.environmentId, web.id), draftId, {
      threadId: ThreadId.make("unsent-draft-thread"),
      createdAt: "2026-01-02T00:00:00.000Z",
    });
    initial.setPrompt(draftId, "Unsent prompt");

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const draftRow = screen.getByTestId("sidebar-draft-row");
    await expect.element(draftRow).toBeInTheDocument();
    await expect.element(screen.getByText("Thread 0").first()).toBeInTheDocument();
    await userEvent.keyboard("{Control>}");
    await expect.element(screen.getByText("Ctrl+1")).toBeVisible();
    await expect.element(draftRow.getByText("Ctrl+1")).toBeVisible();
    await expect.element(screen.getByText("Ctrl+2")).toBeVisible();
    await userEvent.keyboard("{/Control}");

    // Previous thread from the open thread steps up to the draft above it.
    await userEvent.keyboard("{Control>}{Shift>}{BracketLeft}{/Shift}{/Control}");
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).toBe(`/draft/${draftId}`),
    );
    await userEvent.keyboard("{Control>}2{/Control}");
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).not.toBe(`/draft/${draftId}`),
    );
    await userEvent.keyboard("{Control>}1{/Control}");
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).toBe(`/draft/${draftId}`),
    );
  });
});

function threadShell(projectId: ProjectId, index: number): EnvironmentThreadShell {
  return makeThreadFixture({
    environmentId: EnvironmentId.make("local"),
    id: ThreadId.make(`thread-${index}`),
    projectId,
    title: `Thread ${index}`,
  });
}

describe("sidebar render isolation", () => {
  // regression: #33100 Cmd+J re-rendered every sidebar row, which took hundreds of ms with many threads
  it("does not re-render thread rows when a quick Mod shortcut opens and focuses the terminal", async () => {
    using _drafts = emptyDrafts();
    using stack = new DisposableStack();
    const activeProject = project("active");
    const threads = Array.from({ length: 5 }, (_, index) => threadShell(activeProject.id, index));
    const routeThreadRef: ScopedThreadRef = {
      environmentId: activeProject.environmentId,
      threadId: threads[0]!.id,
    };
    threads.unshift(threadShell(activeProject.id, 100));
    // A real wall-clock minute tick mid-test re-renders every row and reads as a leak.
    vi.mocked(useNowMinute).mockReturnValue("2026-01-01T00:00");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef: routeThreadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef,
    });
    const terminal = document.createElement("div");
    terminal.dataset.terminalOwner = "drawer";
    const terminalInput = document.createElement("textarea");
    terminal.append(terminalInput);
    document.body.append(terminal);
    stack.defer(() => terminal.remove());
    stack.defer(() => useTerminalUiStateStore.getState().setTerminalOpen(routeThreadRef, false));
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    await expect.element(screen.getByText("Thread 4").first()).toBeInTheDocument();
    const rowRenders = () => vi.mocked(SortableThreadRow).mock.calls.length;

    using _timers = fakeTimers();
    const modifier = isMacPlatform(navigator.platform) ? "Meta" : "Control";
    const beforeShortcut = rowRenders();
    await userEvent.keyboard(`{${modifier}>}`);
    await act(() => useTerminalUiStateStore.getState().setTerminalOpen(routeThreadRef, true));
    await act(() => terminalInput.focus());
    await userEvent.keyboard(`{/${modifier}}`);
    await act(() => terminalInput.blur());
    expect(
      rowRenders() - beforeShortcut,
      "thread rows re-rendered while opening the terminal with a quick Mod shortcut",
    ).toBe(0);

    const jumpLabelsSince = (start: number) =>
      vi
        .mocked(SortableThreadRow)
        .mock.calls.slice(start)
        .map(([props]) => props.jumpLabel)
        .filter((label) => label !== null);
    const beforeHold = rowRenders();
    await userEvent.keyboard(`{${modifier}>}`);
    await act(() => vi.advanceTimersByTime(THREAD_JUMP_HINT_SHOW_DELAY_MS));
    expect(jumpLabelsSince(beforeHold), "holding Mod showed no jump hints").toHaveLength(2);
    const beforeRelease = rowRenders();
    await userEvent.keyboard(`{/${modifier}}`);
    expect(rowRenders()).toBeGreaterThan(beforeRelease);
    expect(jumpLabelsSince(beforeRelease)).toEqual([]);
  });
});

describe("sidebar thread rename", () => {
  // regression: #35151 an untouched rename wrote back the title it opened with over a newer one
  it.each(["{Enter}", "{Tab}"])(
    "ending an untouched rename with %s keeps a title that arrived while it was open",
    async (finish) => {
      const activeProject = project("active");
      const routeThreadRef: ScopedThreadRef = {
        environmentId: activeProject.environmentId,
        threadId: ThreadId.make("thread-0"),
      };
      const shellTitled = (title: string) => ({ ...threadShell(activeProject.id, 0), title });
      const updateMetadata = vi.fn().mockResolvedValue({ _tag: "Success" });
      vi.mocked(useOrchestrationCommand).mockReturnValue(updateMetadata);
      vi.mocked(readEnvironmentScope).mockReturnValue(true);
      vi.mocked(useEnvironmentScope).mockReturnValue(true);
      vi.mocked(useProjects).mockReturnValue([activeProject]);
      vi.mocked(useQuietThreadShells).mockReturnValue([shellTitled("Fix the login redirect")]);
      vi.mocked(useThreadRouteTarget).mockReturnValue({
        kind: "server",
        threadRef: routeThreadRef,
      });
      vi.mocked(useHandleNewThread).mockReturnValue({
        activeDraftThread: null,
        activeThread: null,
        defaultProjectRef: {
          environmentId: activeProject.environmentId,
          projectId: activeProject.id,
        },
        defaultProjectFallbackReady: true,
        handleNewThread: vi.fn().mockResolvedValue(null),
        routeDraftId: null,
        routeThreadRef,
      });
      const tree = () => (
        <SidebarProvider>
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </SidebarProvider>
      );
      await using screen = await render(tree());
      await userEvent.dblClick(screen.getByText("Fix the login redirect").first());
      const input = screen.getByRole("textbox", { name: "Thread title" });
      await expect.element(input).toHaveValue("Fix the login redirect");

      vi.mocked(useQuietThreadShells).mockReturnValue([shellTitled("Generated title")]);
      await screen.rerender(tree());
      await userEvent.keyboard(finish);

      await expect.element(input).not.toBeInTheDocument();
      expect(updateMetadata).not.toHaveBeenCalled();
    },
  );
});

describe("sidebar thread click", () => {
  // regression: #40715 macOS counts quick clicks on different rows, so the next row got detail 2 and was ignored
  it("opens another thread when the click arrives with a double-click count", async () => {
    const activeProject = project("active");
    const threads = [threadShell(activeProject.id, 0), threadShell(activeProject.id, 1)];
    const routeThreadRef: ScopedThreadRef = {
      environmentId: activeProject.environmentId,
      threadId: threads[0]!.id,
    };
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef: routeThreadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef,
    });
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
      { router: "/local/thread-0" },
    );
    const navigate = vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined);

    const openRow = screen.getByText("Thread 0").first().element();
    await act(() => {
      openRow.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, detail: 2 }),
      );
    });
    expect(navigate).not.toHaveBeenCalled();

    const row = screen.getByText("Thread 1").first().element();
    await act(() => {
      row.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 2 }));
    });

    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({ params: expect.objectContaining({ threadId: "thread-1" }) }),
    );
  });
});

describe("sidebar settle and advance", () => {
  it("advances from the parent row when settling an open linked delegated task", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, sidebarWorkingShelfEnabled: false });

    const local = project("local-work");
    const linked = { ...project("linked-work"), environmentId: EnvironmentId.make("linked") };
    const first = { ...threadShell(local.id, 0), activeOrderKey: "aa" };
    const parent = { ...threadShell(local.id, 1), activeOrderKey: "ba" };
    const next = { ...threadShell(local.id, 2), activeOrderKey: "ca" };
    const parentRef = scopeThreadRef(parent.environmentId, parent.id);
    const child = makeThreadFixture({
      environmentId: linked.environmentId,
      projectId: linked.id,
      id: ThreadId.make("delegated-task"),
      delegatedFrom: { ...parentRef, title: parent.title },
    });
    const childRef = scopeThreadRef(child.environmentId, child.id);
    stack.defer(() => ThreadUndo.invalidate("settle", scopedThreadKey(childRef)));

    vi.mocked(useProjects).mockReturnValue([local, linked]);
    vi.mocked(useQuietThreadShells).mockReturnValue([first, parent, next, child]);
    vi.mocked(useDelegatedUnderParent).mockReturnValue(new Set([threadKey(childRef)]));
    vi.mocked(useThreadRouteTarget).mockReset();
    vi.mocked(readEnvironmentServerConfigLoaded).mockReturnValue(true);
    let childShell = child;
    vi.mocked(readThreadShell).mockImplementation((ref) =>
      scopedThreadKey(ref) === scopedThreadKey(childRef) ? childShell : null,
    );
    const settle = vi.fn().mockImplementation(() => {
      childShell = { ...child, settledOverride: "settled", settledAt: child.createdAt };
      return Promise.resolve(AsyncResult.success(undefined));
    });
    vi.mocked(useOrchestrationCommand).mockReturnValue(settle);
    stack.defer(() => {
      vi.mocked(useProjects).mockReset();
      vi.mocked(useQuietThreadShells).mockReset();
      vi.mocked(useDelegatedUnderParent).mockReset();
      vi.mocked(readEnvironmentServerConfigLoaded).mockReset();
      vi.mocked(readThreadShell).mockReset();
      vi.mocked(useOrchestrationCommand).mockReset();
    });

    const root = createRootRoute({
      component: () => (
        <SidebarProvider>
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </SidebarProvider>
      ),
    });
    const router = createRouter({
      routeTree: root.addChildren([
        createRoute({ getParentRoute: () => root, path: "/" }),
        createRoute({ getParentRoute: () => root, path: "/$environmentId/$threadId" }),
      ]),
      history: createMemoryHistory({ initialEntries: [`/${linked.environmentId}/${child.id}`] }),
      disableGlobalCatchBoundary: true,
    });
    await using screen = await render(<RouterProvider router={router} />, {
      // The sidebar reads the thread params from this router.
      router: false,
    });
    const row = (ref: ScopedThreadRef) =>
      screen.container.querySelector(`[data-sidebar-row="${scopedThreadKey(ref)}"]`);
    expect(row(parentRef)).toHaveAttribute("aria-current", "page");
    expect(row(childRef)).toBeNull();

    await act(() => expect(settleAndAdvance(childRef)).toBe(true));

    expect(settle).toHaveBeenCalledExactlyOnceWith({
      environmentId: linked.environmentId,
      input: { threadId: child.id },
    });
    await vi.waitFor(() =>
      expect(router.state.location.pathname).toBe(`/${local.environmentId}/${next.id}`),
    );
  });
});

describe("sidebar thread menu", () => {
  it("tells the menu whether the keyboard opened it", async () => {
    const activeProject = project("active");
    const thread = threadShell(activeProject.id, 0);
    const threadRef = { environmentId: activeProject.environmentId, threadId: thread.id };
    const show = vi.fn().mockResolvedValue(null);
    vi.mocked(readLocalApi).mockReturnValue({ contextMenu: { show } } as unknown as LocalApi);
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([thread]);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: threadRef,
    });
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const row = screen.getByText("Thread 0").first();
    await expect.element(row).toBeInTheDocument();
    row.element().closest<HTMLElement>("[data-sidebar-row]")!.focus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(1));
    expect(show.mock.lastCall?.[2]).toBe("keyboard");
    await userEvent.click(row, { button: "right" });
    await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(2));
    expect(show.mock.lastCall?.[2]).toBe("mouse");
  });
});

describe("sidebar settled pagination", () => {
  it("keeps the viewport in place when showing more settled threads", async () => {
    using stack = new DisposableStack();
    const style = document.createElement("style");
    style.textContent = appCss;
    document.head.append(style);
    stack.defer(() => style.remove());
    const focusController = createWorkspaceFocusController(document);
    stack.defer(() => focusController.dispose());
    let loading = false;
    const originalShelf = vi.mocked(shelfHooks.useOlderSettledShelf).getMockImplementation()!;
    using _shelf = vi.spyOn(shelfHooks, "useOlderSettledShelf").mockImplementation((input) => ({
      ...originalShelf(input),
      loading,
      retry: () => {
        loading = true;
      },
    }));
    const activeProject = project("active");
    const threads = Array.from({ length: 70 }, (_, index) =>
      makeThreadFixture({
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
        id: ThreadId.make(`settled-${index}`),
        title: `Settled thread ${index}`,
        settledOverride: "settled",
        settledAt: "2026-01-01T00:00:00.000Z",
      }),
    );
    threads.unshift(threadShell(activeProject.id, 100));
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useThreadRouteTarget).mockReturnValue({
      kind: "server",
      threadRef: { environmentId: activeProject.environmentId, threadId: threads[0]!.id },
    });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: { environmentId: activeProject.environmentId, threadId: threads[0]!.id },
    });
    vi.mocked(useServerConfigs).mockReturnValue(
      new Map([
        [
          activeProject.environmentId,
          {
            scratchWorkspaceRoot: null,
            shellThreadFamilies: false,
          } as unknown as EnvironmentServerConfig,
        ],
      ]),
    );
    await using screen = await render(
      <SidebarProvider
        {...workspaceAreaProps("sidebar", 0, "Threads")}
        style={{ height: 400, minHeight: 400 }}
      >
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const shelf = screen.container.querySelector<HTMLElement>(
      '[data-sidebar-row="shelf:settled"]',
    )!;
    if (shelf.getAttribute("aria-expanded") === "false") await act(() => shelf.click());
    const more = screen.getByRole("button", { name: "Show 25 more", exact: true });
    await expect.element(more).toBeInTheDocument();
    const moreButton = more.element() as HTMLButtonElement;
    const viewport = moreButton.closest<HTMLElement>('[data-slot="scroll-area-viewport"]')!;
    viewport.style.height = "300px";
    viewport.style.maxHeight = "300px";
    moreButton.scrollIntoView({ block: "nearest" });
    const before = viewport.scrollTop;
    expect(before).toBeGreaterThan(0);
    moreButton.focus({ preventScroll: true });
    await act(() => moreButton.click());
    await expect
      .element(screen.getByRole("button", { name: "Loading", exact: true }))
      .toBeInTheDocument();
    await expect
      .element(screen.getByRole("button", { name: "Loading", exact: true }))
      .toHaveFocus();
    expect(viewport.scrollTop).toBe(before);
    const loadedRows = screen.container.querySelectorAll("[data-thread-item]").length;
    await act(() => moreButton.click());
    expect(screen.container.querySelectorAll("[data-thread-item]")).toHaveLength(loadedRows);
  });
});

describe("sidebar projects layout", () => {
  it("counts the threads that need you in a closed project", async () => {
    using stack = new DisposableStack();
    const initialUiState = useUiStateStore.getState();
    stack.defer(() => useUiStateStore.setState(initialUiState, true));
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: true });
    const web = project("web");
    vi.mocked(useProjects).mockReturnValue([web]);
    const viewed = threadShell(web.id, 0);
    const waiting = { ...threadShell(web.id, 1), title: "Waiting on approval" };
    vi.mocked(useQuietThreadShells).mockReturnValue([
      viewed,
      { ...waiting, hasPendingApprovals: true },
    ]);
    const threadRef = scopeThreadRef(viewed.environmentId, viewed.id);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: null,
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn(),
      routeDraftId: null,
      routeThreadRef: threadRef,
    });

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "web", exact: true }));

    await expect
      .element(screen.getByRole("button", { name: /^web\s*1 thread needs you$/ }))
      .toHaveAttribute("aria-expanded", "false");
    await expect.element(screen.getByText("Waiting on approval")).not.toBeInTheDocument();
    await expect.element(screen.getByText("Thread 0")).toBeInTheDocument();
  });

  it("reveals an empty checkout on request and keeps the existing checkout's threads under their live branch", async () => {
    using stack = new DisposableStack();
    stack.use(emptyDrafts());
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: true });
    const web = project("checkout");
    const root = threadShell(web.id, 0);
    const linked = { ...threadShell(web.id, 1), worktreePath: "/trees/one", branch: "old" };
    const pinned = {
      ...threadShell(web.id, 2),
      worktreePath: "/trees/one",
      pinnedAt: "2026-03-01T09:00:00.000Z",
      hasPendingApprovals: true,
    };
    const startThread = vi.fn().mockResolvedValue(null);
    const threadRef = scopeThreadRef(root.environmentId, root.id);
    vi.mocked(useProjects).mockReturnValue([web]);
    vi.mocked(useQuietThreadShells).mockReturnValue([root, linked, pinned]);
    vi.mocked(useConnectedEnvironmentIds).mockReturnValue([web.environmentId]);
    vi.mocked(useServerConfigs).mockReturnValue(
      new Map([
        [
          web.environmentId,
          {
            environment: { capabilities: { worktreeInventory: true } },
          } as unknown as EnvironmentServerConfig,
        ],
      ]),
    );
    vi.mocked(useEnvironmentScope).mockReturnValue(true);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: null,
      defaultProjectFallbackReady: true,
      handleNewThread: startThread,
      routeDraftId: null,
      routeThreadRef: threadRef,
    });
    const query = Atom.make(
      AsyncResult.success([
        { path: web.workspaceRoot, branch: "main", head: null, isProjectRoot: true },
        { path: "/trees/one", branch: "loopy/live", head: null, isProjectRoot: false },
        { path: "/trees/two", branch: "loopy/empty", head: null, isProjectRoot: false },
      ]),
    );
    using _inventory = vi.spyOn(vcsEnvironment, "listWorktrees").mockReturnValue(query);
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const branch = screen.getByRole("button", { name: /^loopy\/live/ });
    const empty = screen.getByRole("button", { name: "New thread in loopy/empty" });
    await expect.element(branch).toHaveAttribute("aria-expanded", "true");
    await expect.element(screen.getByText("Thread 1")).toBeInTheDocument();
    await expect.element(empty).not.toBeInTheDocument();
    await userEvent.click(branch);
    await expect.element(screen.getByText("Thread 1")).not.toBeInTheDocument();
    await expect.element(screen.getByText("Thread 2")).toBeInTheDocument();
    await expect.element(branch).toHaveAccessibleName(/Needs your attention/);
    await expect.element(screen.getByText("Thread 0")).toBeInTheDocument();
    await userEvent.click(branch);
    await userEvent.click(screen.getByRole("button", { name: "Show 1 more worktree" }));
    await userEvent.click(empty);
    expect(startThread).toHaveBeenCalledWith(scopeProjectRef(web.environmentId, web.id), {
      branch: "loopy/empty",
      worktreePath: "/trees/two",
      envMode: "worktree",
      startFromOrigin: false,
    });
  });

  function checkoutsInUseFixture(stack: DisposableStack) {
    stack.use(emptyDrafts());
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: true });
    const web = project("selection");
    const root = threadShell(web.id, 0);
    const parked = {
      ...threadShell(web.id, 1),
      worktreePath: "/trees/parked",
      settledOverride: "settled" as const,
      settledAt: "2026-03-01T09:00:00.000Z",
    };
    const snoozed = {
      ...threadShell(web.id, 2),
      worktreePath: "/trees/snoozed",
      snoozedAt: "2026-03-01T09:00:00.000Z",
      snoozedUntil: "2999-01-01T09:00:00.000Z",
    };
    const routeTo = (thread: EnvironmentThreadShell) => {
      const threadRef = scopeThreadRef(thread.environmentId, thread.id);
      vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef });
      vi.mocked(useHandleNewThread).mockReturnValue({
        activeDraftThread: null,
        activeThread: null,
        defaultProjectRef: null,
        defaultProjectFallbackReady: true,
        handleNewThread: vi.fn(),
        routeDraftId: null,
        routeThreadRef: threadRef,
      });
    };
    vi.mocked(useProjects).mockReturnValue([web]);
    vi.mocked(useQuietThreadShells).mockReturnValue([root, parked, snoozed]);
    vi.mocked(useConnectedEnvironmentIds).mockReturnValue([web.environmentId]);
    vi.mocked(useServerConfigs).mockReturnValue(
      new Map([
        [
          web.environmentId,
          {
            environment: { capabilities: { worktreeInventory: true } },
          } as unknown as EnvironmentServerConfig,
        ],
      ]),
    );
    vi.mocked(useEnvironmentScope).mockReturnValue(true);
    const query = Atom.make(
      AsyncResult.success([
        { path: web.workspaceRoot, branch: "main", head: null, isProjectRoot: true },
        { path: "/trees/idle", branch: "loopy/idle", head: null, isProjectRoot: false },
        { path: "/trees/parked", branch: "loopy/parked", head: null, isProjectRoot: false },
        { path: "/trees/snoozed", branch: "loopy/snoozed", head: null, isProjectRoot: false },
      ]),
    );
    stack.use(vi.spyOn(vcsEnvironment, "listWorktrees").mockReturnValue(query));
    const sidebar = () => (
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>
    );
    return { root, parked, routeTo, sidebar };
  }

  it("keeps a settled thread's checkout listed while it is open and tucks it away after", async () => {
    using stack = new DisposableStack();
    const { root, parked, routeTo, sidebar } = checkoutsInUseFixture(stack);
    routeTo(parked);
    await using screen = await render(sidebar());
    const parkedRow = screen.getByRole("button", { name: /^loopy\/parked/ });
    await expect.element(parkedRow).toHaveAttribute("aria-current", "location");
    await expect
      .element(screen.getByRole("button", { name: /^loopy\/idle/ }))
      .not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("button", { name: "Show 1 more worktree" }))
      .toBeVisible();

    routeTo(root);
    await screen.rerender(sidebar());
    await expect.element(parkedRow).not.toBeInTheDocument();
    const more = screen.getByRole("button", { name: "Show 2 more worktrees" });
    await expect.element(more).toHaveAttribute("aria-expanded", "false");
    (more.element() as HTMLButtonElement).focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(parkedRow).not.toHaveAttribute("aria-current");
    const fewer = screen.getByRole("button", { name: "Show fewer worktrees" });
    await expect.element(fewer).toHaveAttribute("aria-expanded", "true");
    await expect.element(fewer).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(parkedRow).not.toBeInTheDocument();
  });

  it("lists a snoozed thread's checkout without a reveal, in grouped view only", async () => {
    using stack = new DisposableStack();
    const viewsKey = "loopy:sidebar:worktree-views:v1";
    const savedViews = localStorage.getItem(viewsKey);
    stack.defer(() =>
      savedViews === null
        ? localStorage.removeItem(viewsKey)
        : localStorage.setItem(viewsKey, savedViews),
    );
    const { root, routeTo, sidebar } = checkoutsInUseFixture(stack);
    routeTo(root);
    await using screen = await render(sidebar());
    const snoozedRow = screen.getByRole("button", { name: /^loopy\/snoozed/ });
    const more = screen.getByRole("button", { name: "Show 2 more worktrees" });
    await expect.element(snoozedRow).toBeVisible();
    await expect.element(more).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Show flat thread list" }));
    await expect.element(snoozedRow).not.toBeInTheDocument();
    await expect.element(more).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Group threads by worktree" }));
    await expect.element(snoozedRow).toBeVisible();
  });

  it("keeps the last segment of worktree names that share a prefix in view at the narrowest width", async () => {
    // Start at desktop width, then check the larger touch target used in a narrow window.
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    await page.viewport(1280, 800);
    await using _viewport = {
      [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
    };
    using stack = new DisposableStack();
    stack.use(emptyDrafts());
    const style = document.createElement("style");
    style.textContent = appCss;
    document.head.append(style);
    stack.defer(() => style.remove());
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: true });
    const web = project("tickets");
    const root = threadShell(web.id, 0);
    const describedBranch = "longer-handle/DPS-7812-fix-login-redirect";
    const branches = [
      "longer-handle/KEY-1234",
      "longer-handle/KEY-5678",
      "longer-handle/KEY-9012",
      "ab/KEY-101",
      "ab/KEY-202",
      "ab/KEY-303",
    ];
    const waiting = {
      ...threadShell(web.id, 1),
      worktreePath: "/trees/0",
      branch: branches[0]!,
      hasPendingApprovals: true,
    };
    const threadRef = scopeThreadRef(root.environmentId, root.id);
    vi.mocked(useProjects).mockReturnValue([web]);
    vi.mocked(useQuietThreadShells).mockReturnValue([root, waiting]);
    vi.mocked(useConnectedEnvironmentIds).mockReturnValue([web.environmentId]);
    vi.mocked(useServerConfigs).mockReturnValue(
      new Map([
        [
          web.environmentId,
          {
            environment: { capabilities: { worktreeInventory: true } },
          } as unknown as EnvironmentServerConfig,
        ],
      ]),
    );
    vi.mocked(useEnvironmentScope).mockReturnValue(true);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: null,
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn(),
      routeDraftId: null,
      routeThreadRef: threadRef,
    });
    const query = Atom.make(
      AsyncResult.success([
        { path: web.workspaceRoot, branch: "main", head: null, isProjectRoot: true },
        ...[...branches, describedBranch].map((branch, index) => ({
          path: `/trees/${index}`,
          branch,
          head: null,
          isProjectRoot: false,
        })),
      ]),
    );
    using _inventory = vi.spyOn(vcsEnvironment, "listWorktrees").mockReturnValue(query);
    // Use the bundled font so the ticket measurements do not depend on the host's system font.
    await document.fonts.load('500 14px "Inter Variable"');
    const sidebar = (width: number) => (
      <SidebarProvider>
        <div
          className="flex h-[40rem] flex-col"
          style={{ width: width - 1, fontFamily: "Inter Variable" }}
        >
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </div>
      </SidebarProvider>
    );
    await using screen = await render(sidebar(resolveThreadSidebarMinimumWidth(0)));
    await userEvent.click(screen.getByRole("button", { name: "Show 6 more worktrees" }));
    const rowFor = (branch: string) =>
      screen.getByRole("button", { name: new RegExp(`^${branch}`) });
    const nameOf = (branch: string) => {
      const label = rowFor(branch).element().querySelector("span[aria-hidden]")!;
      return { label, head: label.firstElementChild!, tail: label.lastElementChild! };
    };
    const tailInView = (branch: string) => {
      const { label, tail } = nameOf(branch);
      const box = label.getBoundingClientRect();
      const shown = tail.getBoundingClientRect();
      return shown.left >= box.left - 0.5 && shown.right <= box.right + 0.5;
    };

    // Long rows come first: once their heads are cut, every head mounted with them is fitted.
    for (const branch of branches) {
      // The full name stays the accessible one, with no ellipsis in it.
      await expect.element(rowFor(branch)).not.toHaveAccessibleName(/…/);
      const { head, tail } = nameOf(branch);
      const cut = branch.startsWith("longer-handle/");
      expect(tail.textContent).toBe(branch.split("/").at(-1));
      await expect.poll(() => head.hasAttribute("data-overflow")).toBe(cut);
      expect(getComputedStyle(tail, "::before").content).toBe(cut ? '"…"' : "none");
      expect(tailInView(branch)).toBe(true);
    }
    const { label } = nameOf(describedBranch);
    const issue = label.children[1]!;
    expect(issue.textContent).toBe("DPS-7812");
    const box = label.getBoundingClientRect();
    const shown = issue.getBoundingClientRect();
    expect(shown.left).toBeGreaterThanOrEqual(box.left);
    expect(shown.right).toBeLessThanOrEqual(box.right);
    const waitingRow = rowFor(branches[0]!).element();
    const dot = waitingRow.querySelector('[role="img"]')!;
    expect(dot).toHaveAccessibleName("Needs your attention");
    expect(dot.getBoundingClientRect().left).toBeGreaterThanOrEqual(
      nameOf(branches[0]!).label.getBoundingClientRect().right,
    );

    // On hover the New thread button takes the status's place, and the name gives way to it.
    const newThread = screen.getByRole("button", { name: `New thread in ${branches[0]}` });
    for (const viewportWidth of [1280, 600]) {
      await page.viewport(viewportWidth, 800);
      await userEvent.hover(waitingRow);
      await expect.poll(() => tailInView(branches[0]!)).toBe(true);
      expect(nameOf(branches[0]!).label.getBoundingClientRect().right).toBeLessThanOrEqual(
        newThread.element().getBoundingClientRect().left,
      );
    }

    await screen.rerender(sidebar(320));
    for (const branch of branches) {
      await expect.poll(() => nameOf(branch).head.hasAttribute("data-overflow")).toBe(false);
    }
  });

  it("lists threads with no project under Threads, below the projects", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: true });
    const web = project("web");
    const scratch = { ...project("scratch"), isScratch: true as const };
    vi.mocked(useProjects).mockReturnValue([web, scratch]);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      { ...threadShell(web.id, 0), title: "Project work" },
      { ...threadShell(scratch.id, 1), title: "Quick chat" },
    ]);
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: null,
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn(),
      routeDraftId: null,
      routeThreadRef: null,
    });
    const startScratchThread = vi.fn().mockResolvedValue(undefined);
    vi.mocked(useScratchProject).mockReturnValue({
      scratchWorkspaceRootFor: () => "/scratch",
      scratchEnvironmentId: () => web.environmentId,
      openScratchProject: vi.fn(),
      startScratchThread,
    });

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );

    await expect.element(screen.getByText("Quick chat")).toBeInTheDocument();
    expect(
      screen.container.querySelectorAll('[data-testid="sidebar-project-folder"]'),
    ).toHaveLength(1);
    const order = [
      ...screen.container.querySelectorAll(
        '[data-testid="sidebar-projects-heading"], [data-testid="sidebar-threads-heading"], [data-thread-item]',
      ),
    ].map((element) => element.getAttribute("data-testid") ?? element.textContent);
    expect(order).toEqual([
      "sidebar-projects-heading",
      expect.stringContaining("Project work"),
      "sidebar-threads-heading",
      expect.stringContaining("Quick chat"),
    ]);
    await userEvent.click(screen.getByRole("button", { name: "New thread without a project" }));
    expect(startScratchThread).toHaveBeenCalledExactlyOnceWith(web.environmentId);
  });

  it("keeps the Threads button when there are no projects or threads yet", async () => {
    using _drafts = emptyDrafts();
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: true });
    const local = EnvironmentId.make("local");
    vi.mocked(useProjects).mockReturnValue([]);
    vi.mocked(useQuietThreadShells).mockReturnValue([]);
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: null,
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn(),
      routeDraftId: null,
      routeThreadRef: null,
    });
    const startScratchThread = vi.fn().mockResolvedValue(undefined);
    vi.mocked(useScratchProject).mockReturnValue({
      scratchWorkspaceRootFor: () => "/scratch",
      scratchEnvironmentId: () => local,
      openScratchProject: vi.fn(),
      startScratchThread,
    });

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );

    await expect.element(screen.getByText("No projects yet")).toBeInTheDocument();
    await expect.element(screen.getByTestId("sidebar-projects-heading")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "New thread without a project" }));
    expect(startScratchThread).toHaveBeenCalledExactlyOnceWith(local);
  });

  it("floats recently active threads to the top of their project while keeping pinned threads above", async () => {
    using stack = new DisposableStack();
    const initialUiState = useUiStateStore.getState();
    stack.defer(() => useUiStateStore.setState(initialUiState, true));
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      boringSidebarEnabled: true,
      sidebarThreadSortOrder: "updated_at",
    });
    const web = project("web");
    vi.mocked(useProjects).mockReturnValue([web]);
    const pinnedThread = {
      ...threadShell(web.id, 0),
      title: "Pinned old",
      createdAt: "2026-03-01T08:00:00.000Z",
      updatedAt: "2026-03-01T08:00:00.000Z",
      latestUserAuthoredMessageAt: "2026-03-01T08:00:00.000Z",
      pinnedAt: "2026-03-01T09:00:00.000Z",
      pinOrderKey: "a",
    };
    const newerIdle = {
      ...threadShell(web.id, 1),
      title: "Newer idle",
      createdAt: "2026-03-09T10:00:00.000Z",
      updatedAt: "2026-03-09T12:00:00.000Z",
      latestUserAuthoredMessageAt: "2026-03-09T10:00:00.000Z",
      activeOrderKey: "a",
    };
    const olderActive = {
      ...threadShell(web.id, 2),
      title: "Older active",
      createdAt: "2026-03-09T09:00:00.000Z",
      updatedAt: "2026-03-09T11:00:00.000Z",
      latestUserAuthoredMessageAt: "2026-03-09T11:00:00.000Z",
      activeOrderKey: "m",
    };
    const manualFirst = {
      ...threadShell(web.id, 3),
      title: "Manual first",
      createdAt: "2026-03-09T09:30:00.000Z",
      updatedAt: "2026-03-09T09:30:00.000Z",
      latestUserAuthoredMessageAt: "2026-03-09T09:30:00.000Z",
      activeOrderKey: "a",
    };
    const newerIdleWithKeys = { ...newerIdle, activeOrderKey: "z" };
    vi.mocked(useQuietThreadShells).mockReturnValue([
      pinnedThread,
      newerIdleWithKeys,
      olderActive,
      manualFirst,
    ]);
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: null,
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn(),
      routeDraftId: null,
      routeThreadRef: null,
    });

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );

    const renderedTitles = () =>
      [...screen.container.querySelectorAll("[data-thread-item]")].map(
        (element) => element.textContent ?? "",
      );

    expect(renderedTitles()).toEqual([
      expect.stringContaining("Pinned old"),
      expect.stringContaining("Older active"),
      expect.stringContaining("Newer idle"),
      expect.stringContaining("Manual first"),
    ]);

    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      boringSidebarEnabled: true,
      sidebarThreadSortOrder: "created_at",
    });
    await screen.rerender(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    expect(renderedTitles()).toEqual([
      expect.stringContaining("Pinned old"),
      expect.stringContaining("Newer idle"),
      expect.stringContaining("Manual first"),
      expect.stringContaining("Older active"),
    ]);

    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      boringSidebarEnabled: true,
      sidebarThreadSortOrder: "manual",
    });
    await screen.rerender(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    expect(renderedTitles()).toEqual([
      expect.stringContaining("Pinned old"),
      expect.stringContaining("Manual first"),
      expect.stringContaining("Older active"),
      expect.stringContaining("Newer idle"),
    ]);
  });
});

describe("sidebar project profiles", () => {
  function setup(stack: DisposableStack, projectsLayout: boolean) {
    stack.use(emptyDrafts());
    const previousSettings = getClientSettings();
    const previousUi = useUiStateStore.getState();
    const previousProfiles = localStorage.getItem(PROJECT_PROFILES_KEY);
    stack.defer(() => {
      __setClientSettingsForTests(previousSettings);
      useUiStateStore.setState(previousUi, true);
      useThreadSelectionStore.getState().clearSelection();
      if (previousProfiles === null) localStorage.removeItem(PROJECT_PROFILES_KEY);
      else localStorage.setItem(PROJECT_PROFILES_KEY, previousProfiles);
    });
    const { local, remote, app, clone, website, personal, work, home } = projectProfileFixtures();
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      boringSidebarEnabled: projectsLayout,
      sidebarWorkingShelfEnabled: true,
    });
    const projects = [app, website, personal, { ...clone, repositoryIdentity: null }];
    vi.mocked(useProjects).mockReturnValue(projects);
    vi.mocked(usePrimaryEnvironmentId).mockReturnValue(local);
    vi.mocked(useConnectedEnvironmentIds).mockReturnValue([local, remote]);
    const config = {
      environment: { capabilities: { worktreeInventory: true } },
    } as unknown as EnvironmentServerConfig;
    vi.mocked(useServerConfigs).mockReturnValue(
      new Map([
        [local, config],
        [remote, config],
      ]),
    );
    stack.use(
      vi.spyOn(vcsEnvironment, "listWorktrees").mockReturnValue(Atom.make(AsyncResult.success([]))),
    );
    vi.mocked(useThreadSearch).mockImplementation((_ids, query) => ({
      query,
      matches: [],
      failed: false,
      isPending: false,
    }));
    const current = threadShell(personal.id, 20);
    const threadRef = scopeThreadRef(local, current.id);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef });
    const startThread = vi.fn().mockResolvedValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: current,
      defaultProjectRef: scopeProjectRef(local, personal.id),
      defaultProjectFallbackReady: true,
      handleNewThread: startThread,
      routeDraftId: null,
      routeThreadRef: threadRef,
    });
    const otherHost = { ...threadShell(app.id, 21), environmentId: remote };
    const checkout = {
      ...threadShell(website.id, 22),
      environmentId: remote,
      branch: "feature",
      worktreePath: "/trees/feature",
    };
    const threads = [
      current,
      otherHost,
      checkout,
      threadShell(personal.id, 23),
      threadShell(app.id, 24),
    ];
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);

    const profiles = [work, home, { ...work, id: "empty", name: "Empty", projectKeys: [] }];
    localStorage.setItem(PROJECT_PROFILES_KEY, JSON.stringify(profiles));
    useUiStateStore.setState({
      projectProfiles: profiles,
      activeProjectProfileId: work.id,
      sidebarProjectScopeKeys: [],
      projectProfileViews: new Map(),
      projectExpandedById: {},
    });
    const select = (id: string | null) =>
      act(() => previousUi.dispatchProjectProfile({ type: "select", id }));
    const draftId = DraftId.make("profile-draft");
    const drafts = useComposerDraftStore.getState();
    drafts.setProjectDraftThreadId(scopeProjectRef(local, app.id), draftId, {
      threadId: ThreadId.make("profile-draft-thread"),
      createdAt: "2026-01-02T00:00:00.000Z",
    });
    drafts.setPrompt(draftId, "Keep my draft");
    return {
      local,
      remote,
      app,
      website,
      personal,
      work,
      home,
      select,
      threads,
      draftId,
      startThread,
    };
  }

  it.each(["Projects", "Inbox"])(
    "scopes %s shelves, search and shortcut destinations",
    async (layout) => {
      using stack = new DisposableStack();
      const { local, remote, app, website, personal, select, threads, draftId } = setup(
        stack,
        layout === "Projects",
      );
      using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
      const shelves = (projectId: ProjectId, offset: number) => [
        { ...threadShell(projectId, offset), pinnedAt: "2026-01-01T00:00:00.000Z" },
        {
          ...threadShell(projectId, offset + 1),
          snoozedAt: "2026-01-01T00:00:00.000Z",
          snoozedUntil: "2099-01-01T00:00:00.000Z",
        },
        asLaunchingThread({ ...threadShell(projectId, offset + 2), runtime: null }),
        ...Array.from({ length: 12 }, (_, index) => ({
          ...threadShell(projectId, offset + 3 + index),
          settledOverride: "settled" as const,
          settledAt: "2026-01-01T00:00:00.000Z",
        })),
      ];
      vi.mocked(useQuietThreadShells).mockReturnValue([
        ...threads,
        ...shelves(app.id, 100),
        ...shelves(personal.id, 200),
      ]);
      const older = (counts: Map<ProjectId, number>) => ({
        older: { before: "2025-01-01T00:00:00.000Z", beforeMs: Date.UTC(2025, 0, 1), counts },
        pages: { reads: [], frontier: null, status: "ready" as const },
      });
      using _olderPages = vi.spyOn(olderSettledThreads, "shelfAtom").mockReturnValue(
        Atom.make(
          new Map([
            [
              local,
              older(
                new Map([
                  [app.id, 3],
                  [personal.id, 46],
                ]),
              ),
            ],
            [
              remote,
              older(
                new Map([
                  [website.id, 2],
                  [app.id, 99],
                ]),
              ),
            ],
          ]),
        ),
      );
      await using screen = await render(
        <SidebarProvider>
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </SidebarProvider>,
      );
      const snoozed = screen.getByTestId("sidebar-snoozed-shelf-toggle");
      const settled = screen.getByTestId("sidebar-settled-shelf-toggle");
      const draft = screen.getByTestId("sidebar-draft-row");
      await expect.element(draft).toBeInTheDocument();
      await expect.element(screen.getByText("Thread 100", { exact: true })).toBeInTheDocument();
      await expect.element(screen.getByText("Thread 200", { exact: true })).not.toBeInTheDocument();
      expect(snoozed.element().textContent).toMatch(/Snoozed\s*1$/);
      await userEvent.click(snoozed);
      await expect.element(screen.getByText("Thread 101", { exact: true })).toBeInTheDocument();
      expect(settled.element().textContent).toMatch(/Settled\s*17$/);
      await userEvent.click(settled);
      await userEvent.click(screen.getByRole("button", { name: "Show 7 more" }));
      expect(
        screen.container.querySelectorAll('[data-thread-item^="local:thread-1"]'),
      ).toHaveLength(layout === "Inbox" ? 14 : 15);
      expect(vi.mocked(shelfHooks.useOlderSettledShelf).mock.lastCall?.[0].scopes).toEqual([
        { environmentId: local, projectIds: [app.id] },
        { environmentId: remote, projectIds: [website.id] },
      ]);
      if (layout === "Inbox") {
        const working = screen.getByTestId("sidebar-working-shelf-toggle");
        expect(working.element().textContent).toMatch(/Working\s*1$/);
        await userEvent.click(working);
      } else {
        await expect
          .element(screen.getByRole("button", { name: /^feature/ }))
          .toHaveAttribute("aria-expanded", "true");
      }
      await expect.element(screen.getByText("Thread 102", { exact: true })).toBeInTheDocument();
      const search = screen.getByRole("combobox", { name: "Search threads" });
      await userEvent.fill(search, "Thread 2");
      await expect.element(draft).not.toBeInTheDocument();
      await expect.element(screen.getByRole("option", { name: /Thread 22/ })).toBeInTheDocument();
      await expect
        .element(screen.getByRole("option", { name: /Thread 21/ }))
        .not.toBeInTheDocument();
      expect(vi.mocked(useThreadSearch).mock.lastCall).toEqual([
        [local, remote],
        "Thread 2",
        {
          projectIdsByEnvironment: { [local]: [app.id], [remote]: [website.id] },
        },
      ]);
      await select("home");
      await expect.element(screen.getByRole("option", { name: /Thread 200/ })).toBeInTheDocument();
      await expect
        .element(screen.getByRole("option", { name: /Thread 24/ }))
        .not.toBeInTheDocument();
      await select("work");
      const results = screen.container.querySelectorAll('[role="option"]');
      expect(results).toHaveLength(2);
      const paths = Array.from(results, (row) =>
        row.textContent?.includes("22") ? "/remote/thread-22" : "/local/thread-24",
      );
      await userEvent.keyboard("{Control>}{Shift>}{BracketRight}{/Shift}{/Control}");
      await vi.waitFor(() => expect(screen.router!.state.location.pathname).toBe(paths[0]));
      await userEvent.keyboard("{Control>}{Shift>}{BracketLeft}{/Shift}{/Control}");
      await vi.waitFor(() => expect(screen.router!.state.location.pathname).toBe(paths[1]));
      await userEvent.keyboard("{Control>}1{/Control}");
      await vi.waitFor(() => expect(screen.router!.state.location.pathname).toBe(paths[0]));
      await userEvent.click(screen.getByRole("button", { name: "Clear thread search" }));
      await expect.element(draft).toBeInTheDocument();
      expect(useComposerDraftStore.getState().draftsByThreadKey[draftId]?.prompt).toBe(
        "Keep my draft",
      );
      await expect.element(snoozed).toHaveAttribute("aria-expanded", "true");
      await expect.element(settled).toHaveAttribute("aria-expanded", "true");
      await expect.element(screen.getByRole("button", { name: "Show 5 more" })).toBeInTheDocument();
    },
  );

  it("edits a temporary multi-project filter without changing the saved profile", async () => {
    using stack = new DisposableStack();
    const { work, select } = setup(stack, false);
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    await userEvent.click(screen.getByRole("combobox", { name: /^Projects: / }));
    await userEvent.click(page.getByRole("option", { name: /personal/ }), { modifiers: ["Shift"] });
    await expect.element(screen.getByText("Thread 20", { exact: true })).toBeInTheDocument();
    expect(useUiStateStore.getState().activeProjectProfileId).toBeNull();
    expect(useUiStateStore.getState().sidebarProjectScopeKeys).toHaveLength(3);
    await userEvent.click(page.getByRole("option", { name: /personal/ }));
    await expect.element(screen.getByText("Thread 24", { exact: true })).not.toBeInTheDocument();
    expect(useUiStateStore.getState().sidebarProjectScopeKeys).toHaveLength(1);
    await select(work.id);
    await expect.element(screen.getByText("Thread 24", { exact: true })).toBeInTheDocument();
    await expect.element(screen.getByText("Thread 20", { exact: true })).not.toBeInTheDocument();
    expect(useUiStateStore.getState().projectProfiles[0]).toEqual(work);
  });

  it("keeps an open draft and its text when its row is hidden and restored", async () => {
    using stack = new DisposableStack();
    const { draftId, select } = setup(stack, false);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "draft", draftId });
    const path = `/draft/${draftId}`;
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
      { router: path },
    );
    const draft = screen.getByTestId("sidebar-draft-row");
    await expect.element(draft).toBeInTheDocument();
    await select("home");
    await expect.element(draft).not.toBeInTheDocument();
    expect(screen.router!.state.location.pathname).toBe(path);
    await select("work");
    await expect.element(draft).toBeInTheDocument();
    expect(screen.router!.state.location.pathname).toBe(path);
    expect(useComposerDraftStore.getState().draftsByThreadKey[draftId]?.prompt).toBe(
      "Keep my draft",
    );
  });

  it("preserves a hidden chat on switches and reload, then reveals a different external route", async () => {
    using stack = new DisposableStack();
    const { local, work, select, draftId } = setup(stack, true);
    const reveal = { observedKey: null, pendingKey: null };
    const sidebar = () => (
      <SidebarProvider>
        <Sidebar routeReveal={reveal} />
      </SidebarProvider>
    );
    await using screen = await render(sidebar());
    const initialPath = screen.router!.state.location.pathname;
    const checkout = screen.getByRole("button", { name: /^feature/ });
    await userEvent.click(checkout);
    await userEvent.click(screen.getByRole("button", { name: "loopy", exact: true }));
    await act(() => useThreadSelectionStore.getState().toggleThread("local:thread-24"));
    await select("home");
    expect(useThreadSelectionStore.getState().selectedThreadKeys.size).toBe(0);
    await expect.element(checkout).toHaveAttribute("aria-expanded", "true");
    await expect.element(screen.getByText("Thread 20")).toBeInTheDocument();
    await select("work");
    await expect.element(checkout).toHaveAttribute("aria-expanded", "false");
    await expect.element(screen.getByText("Thread 20")).not.toBeInTheDocument();
    expect(screen.router!.state.location.pathname).toBe(initialPath);
    await screen.rerender(<SidebarProvider />);
    await act(() => useUiStateStore.setState(readProjectProfileWindow([])));
    const reloaded = { observedKey: null, pendingKey: null };
    const reload = () => (
      <SidebarProvider>
        <Sidebar routeReveal={reloaded} />
      </SidebarProvider>
    );
    await screen.rerender(reload());
    expect(useUiStateStore.getState().activeProjectProfileId).toBe(work.id);
    await expect.element(checkout).toHaveAttribute("aria-expanded", "false");
    await expect
      .element(screen.getByRole("button", { name: "loopy", exact: true }))
      .toHaveAttribute("aria-expanded", "false");
    expect(useComposerDraftStore.getState().draftsByThreadKey[draftId]?.prompt).toBe(
      "Keep my draft",
    );
    await userEvent.fill(screen.getByRole("combobox", { name: "Search threads" }), "Thread 24");
    vi.mocked(useThreadRouteTarget).mockReturnValue({
      kind: "server",
      threadRef: scopeThreadRef(local, ThreadId.make("thread-23")),
    });
    await screen.rerender(reload());
    await expect.element(screen.getByText("Thread 23")).toBeInTheDocument();
    expect(useUiStateStore.getState().activeProjectProfileId).toBeNull();
    expect(useUiStateStore.getState().projectProfiles[0]).toEqual(work);
  });

  it("restores the first visible row after insertions and clamps a missing row's offset", async () => {
    using stack = new DisposableStack();
    const style = document.createElement("style");
    style.textContent = appCss;
    document.head.append(style);
    stack.defer(() => style.remove());
    const { app, select, threads } = setup(stack, false);
    const many = [
      ...threads,
      ...Array.from({ length: 35 }, (_, index) => threadShell(app.id, index + 400)),
    ];
    vi.mocked(useQuietThreadShells).mockReturnValue(many);
    await using screen = await render(
      <SidebarProvider style={{ height: 400, minHeight: 400 }}>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const viewport = screen.container
      .querySelector<HTMLElement>('[data-slot="sidebar-content"]')!
      .closest<HTMLElement>('[data-slot="scroll-area-viewport"]')!;
    viewport.style.height = "240px";
    viewport.style.maxHeight = "240px";
    viewport.scrollTop = 512;
    const before = viewport.scrollTop;
    expect(before).toBeGreaterThan(0);
    await select("home");
    const anchor = useUiStateStore.getState().projectProfileViews.get("work")?.anchor;
    expect(anchor).toBeDefined();
    expect(viewport.scrollTop).toBe(0);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      ...many,
      { ...threadShell(app.id, 500), pinnedAt: "2026-01-01T00:00:00.000Z" },
    ]);
    await select("work");
    const row = viewport.querySelector<HTMLElement>(`[data-sidebar-row="${anchor!.rowKey}"]`)!;
    expect(viewport.scrollTop).toBeGreaterThan(before);
    expect(row.getBoundingClientRect().top - viewport.getBoundingClientRect().top).toBeCloseTo(
      anchor!.offset,
      0,
    );
    await select("home");
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    await select("work");
    expect(viewport.scrollTop).toBeLessThanOrEqual(viewport.scrollHeight - viewport.clientHeight);
    expect(viewport.scrollTop).toBeLessThan(before);
  });

  it("stays empty through search, disconnect and archive, with an explicit way back", async () => {
    using stack = new DisposableStack();
    const { local, remote, app, personal, select, startThread } = setup(stack, true);
    vi.mocked(useConnectedEnvironmentIds).mockReturnValue([local]);
    const reveal = { observedKey: null, pendingKey: null };
    const sidebar = () => (
      <SidebarProvider>
        <Sidebar routeReveal={reveal} />
      </SidebarProvider>
    );
    await using screen = await render(sidebar());
    await userEvent.click(screen.getByRole("button", { name: "New thread", exact: true }));
    expect(startThread).toHaveBeenCalledExactlyOnceWith(scopeProjectRef(local, app.id));
    await select("empty");
    const recover = screen.getByRole("button", { name: "Show all projects" });
    await expect.element(recover).toBeInTheDocument();
    expect(screen.container.querySelector("[data-sidebar-row]")).toBeNull();
    await userEvent.fill(screen.getByRole("combobox", { name: "Search threads" }), "Thread");
    await expect.element(recover).toBeInTheDocument();
    expect(vi.mocked(useThreadSearch).mock.lastCall).toEqual([
      [],
      "Thread",
      { projectIdsByEnvironment: {} },
    ]);
    await select("work");
    await expect.element(screen.getByRole("option", { name: /Thread 24/ })).toBeInTheDocument();
    vi.mocked(useConnectedEnvironmentIds).mockReturnValue([]);
    await screen.rerender(sidebar());
    await expect.element(recover).toBeInTheDocument();
    vi.mocked(useConnectedEnvironmentIds).mockReturnValue([local, remote]);
    vi.mocked(useProjects).mockReturnValue([
      { ...app, archivedAt: "2026-01-01T00:00:00.000Z" },
      personal,
    ]);
    await screen.rerender(sidebar());
    await expect.element(recover).toBeInTheDocument();
    expect(vi.mocked(shelfHooks.useOlderSettledShelf).mock.lastCall?.[0].scopes).toEqual([]);
    expect(screen.container.querySelector('[role="option"]')).toBeNull();
    expect(useUiStateStore.getState().activeProjectProfileId).toBe("work");
    await userEvent.click(recover);
    await expect.element(screen.getByRole("option", { name: /Thread 20/ })).toBeInTheDocument();
  });
});
