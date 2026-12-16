import { RunId, ThreadId } from "@t3tools/contracts";
import { EMPTY_THREAD_HISTORY_META } from "@t3tools/client-runtime/state/thread-history-merge";
import { describe, expect, it } from "vite-plus/test";

import {
  createReadOnlyThreadsController,
  type ReadOnlyThreadsControllerEvent,
} from "./controller.ts";
import { createPersistedThreadSelection } from "./selection.ts";
import { applyTimelineUpdatePatch, type ReadOnlyTimelineSnapshot } from "./timeline.ts";
import {
  FakeReadOnlyThreadsRuntime,
  FIXTURE_ENV_LOCAL,
  FIXTURE_ENV_OTHER,
  makeApprovalRequestItem,
  makeAssistantMessageItem,
  makeProjectShell,
  makeProjectedRow,
  makeRun,
  makeRuntimeRequest,
  makeShellSnapshot,
  makeThreadProjection,
  makeThreadShell,
  makeTurnItemUpdatedEvent,
  makeUserMessageItem,
} from "./testFixtures.ts";

describe("createReadOnlyThreadsController", () => {
  const pathOptions = { platform: "darwin" as const };

  it("keeps main checkout and sibling worktree distinct and prevents selection leaks on workspace change", () => {
    const runtime = new FakeReadOnlyThreadsRuntime();
    const persistedUpdates: Array<ReturnType<typeof createPersistedThreadSelection> | null> = [];
    const controller = createReadOnlyThreadsController({
      adapter: runtime.adapter,
      pathOptions,
      initialWorkspaceFolders: [{ path: "/Users/dev/work/loopy" }],
      onPersistedSelectionChange: (value) => persistedUpdates.push(value),
    });

    runtime.setConnection({
      environmentId: FIXTURE_ENV_LOCAL,
      environmentLabel: "Local",
      phase: "connected",
      error: null,
    });
    runtime.emitShell({
      environmentId: FIXTURE_ENV_LOCAL,
      status: "live",
      snapshot: makeShellSnapshot({
        projects: [
          makeProjectShell({
            id: "proj-work",
            title: "loopy",
            workspaceRoot: "/Users/dev/work/loopy",
          }),
          makeProjectShell({
            id: "proj-personal",
            title: "loopy",
            workspaceRoot: "/Users/dev/personal/loopy",
          }),
        ],
        threads: [
          makeThreadShell({
            id: "t-main",
            projectId: "proj-work",
            title: "Main conversation",
          }),
          makeThreadShell({
            id: "t-wt",
            projectId: "proj-work",
            title: "Worktree conversation",
            branch: "feat/vscode",
            worktreePath: "/Users/dev/work/loopy-wt",
          }),
          makeThreadShell({
            id: "t-personal",
            projectId: "proj-personal",
            title: "Personal conversation",
          }),
        ],
      }),
      error: null,
      generation: 1,
      removedAt: new Map(),
    });

    expect(controller.getState().workspace.kind).toBe("ready");
    expect(controller.getState().workspace.threads.map((t) => t.threadId)).toEqual(["t-main"]);

    const mainRef = { environmentId: FIXTURE_ENV_LOCAL, threadId: ThreadId.make("t-main") };
    runtime.pushThreadStreamItem(mainRef, {
      kind: "snapshot",
      snapshotSequence: 1,
      projection: makeThreadProjection({
        threadId: "t-main",
        projectId: "proj-work",
        title: "Main conversation",
        items: [
          makeUserMessageItem({
            id: "u-main",
            threadId: mainRef.threadId,
            ordinal: 1,
            text: "On main",
          }),
        ],
      }),
    });

    controller.openThread(mainRef.threadId);
    expect(controller.getState().activeThread.kind).toBe("ready");
    expect(controller.getState().activeThread.threadId).toBe("t-main");
    expect(runtime.activeThreadSubscriptionCount(mainRef)).toBe(1);
    expect(persistedUpdates.at(-1)?.threadId).toBe("t-main");

    // Switching VS Code workspace to sibling worktree releases the main subscription and clears selection
    controller.setWorkspaceFolders([{ path: "/Users/dev/work/loopy-wt" }]);
    expect(runtime.activeThreadSubscriptionCount(mainRef)).toBe(0);
    expect(controller.getState().activeThread.kind).toBe("none");
    expect(controller.getState().workspace.activeCheckout?.kind).toBe("worktree");
    expect(controller.getState().workspace.threads.map((t) => t.threadId)).toEqual(["t-wt"]);

    // Switching back to the original main checkout restores the persisted selection for that checkout
    controller.setWorkspaceFolders([{ path: "/Users/dev/work/loopy" }]);
    expect(controller.getState().activeThread.threadId).toBe("t-main");
    expect(runtime.activeThreadSubscriptionCount(mainRef)).toBe(1);

    controller.dispose();
    expect(runtime.activeThreadSubscriptionCount()).toBe(0);
    expect(runtime.activeShellSubscriptionCount()).toBe(0);
  });

  it("distinguishes loading, no-matching-project, no-threads, offline, and subscription-error", () => {
    const runtime = new FakeReadOnlyThreadsRuntime();
    const controller = createReadOnlyThreadsController({
      adapter: runtime.adapter,
      pathOptions,
      initialWorkspaceFolders: [{ path: "/Users/dev/empty-repo" }],
    });

    expect(controller.getState().workspace.kind).toBe("disconnected");

    // Connecting -> loading
    runtime.setConnection({
      environmentId: FIXTURE_ENV_LOCAL,
      phase: "connecting",
      error: null,
    });
    expect(controller.getState().workspace.kind).toBe("loading");

    // Transport is connected, but shell subscription fails -> subscription-error (NOT offline/reconnecting)
    runtime.setConnection({
      environmentId: FIXTURE_ENV_LOCAL,
      phase: "connected",
      error: null,
    });
    runtime.emitShell({
      environmentId: FIXTURE_ENV_LOCAL,
      status: "empty",
      snapshot: null,
      error: "Could not synchronize environment data.",
      generation: 0,
      removedAt: new Map(),
    });
    expect(controller.getState().workspace.kind).toBe("subscription-error");
    expect(controller.getState().workspace.staleReason).toBe("subscription-error");
    expect(controller.getState().workspace.transportPhase).toBe("connected");

    // Transport drops while no shell snapshot -> offline
    runtime.setConnection({
      environmentId: FIXTURE_ENV_LOCAL,
      phase: "offline",
      error: null,
    });
    expect(controller.getState().workspace.kind).toBe("offline");
    expect(controller.getState().workspace.staleReason).toBe("offline");

    // Reconnected with shell containing a different project -> no-matching-project
    runtime.setConnection({
      environmentId: FIXTURE_ENV_LOCAL,
      phase: "connected",
      error: null,
    });
    runtime.emitShell({
      environmentId: FIXTURE_ENV_LOCAL,
      status: "live",
      snapshot: makeShellSnapshot({
        projects: [
          makeProjectShell({
            id: "proj-empty",
            title: "empty-repo",
            workspaceRoot: "/Users/dev/other/empty-repo",
          }),
        ],
        threads: [],
      }),
      error: null,
      generation: 1,
      removedAt: new Map(),
    });
    expect(controller.getState().workspace.kind).toBe("no-matching-project");

    // Opening the matching project with 0 threads -> no-threads
    controller.setWorkspaceFolders([{ path: "/Users/dev/other/empty-repo" }]);
    expect(controller.getState().workspace.kind).toBe("no-threads");
    expect(controller.getState().workspace.activeCheckout?.projectId).toBe("proj-empty");

    controller.dispose();
  });

  it("streams desktop turns live, releases old subscriptions on switch, and rejects late events from previous thread", async () => {
    const runtime = new FakeReadOnlyThreadsRuntime();
    const controller = createReadOnlyThreadsController({
      adapter: runtime.adapter,
      pathOptions,
      initialWorkspaceFolders: [{ path: "/Users/dev/loopy" }],
    });

    const events: ReadOnlyThreadsControllerEvent[] = [];
    const viewTimeline: { current: ReadOnlyTimelineSnapshot | null } = { current: null };
    controller.subscribe((event) => {
      events.push(event);
      if (event.type === "active-thread-changed") {
        if (event.state.activeThread.kind === "none") {
          viewTimeline.current = null;
        } else {
          viewTimeline.current = applyTimelineUpdatePatch(
            viewTimeline.current,
            event.timelineUpdate,
          );
        }
      }
    });

    runtime.setConnection({
      environmentId: FIXTURE_ENV_LOCAL,
      environmentLabel: "Desktop",
      phase: "connected",
      error: null,
    });
    runtime.emitShell({
      environmentId: FIXTURE_ENV_LOCAL,
      status: "live",
      snapshot: makeShellSnapshot({
        projects: [
          makeProjectShell({ id: "proj-1", title: "loopy", workspaceRoot: "/Users/dev/loopy" }),
        ],
        threads: [
          makeThreadShell({ id: "t-1", projectId: "proj-1", title: "First thread" }),
          makeThreadShell({ id: "t-2", projectId: "proj-1", title: "Second thread" }),
        ],
      }),
      error: null,
      generation: 1,
      removedAt: new Map(),
    });

    const ref1 = { environmentId: FIXTURE_ENV_LOCAL, threadId: ThreadId.make("t-1") };
    const ref2 = { environmentId: FIXTURE_ENV_LOCAL, threadId: ThreadId.make("t-2") };
    const run1 = RunId.make("run-1");

    runtime.pushThreadStreamItem(ref1, {
      kind: "snapshot",
      snapshotSequence: 1,
      projection: makeThreadProjection({
        threadId: "t-1",
        projectId: "proj-1",
        title: "First thread",
        runs: [makeRun({ id: "run-1", threadId: ref1.threadId, status: "running" })],
        items: [
          makeUserMessageItem({
            id: "u-1",
            threadId: ref1.threadId,
            ordinal: 1,
            text: "Fix bug",
            runId: run1,
          }),
          makeAssistantMessageItem({
            id: "a-1",
            threadId: ref1.threadId,
            ordinal: 2,
            text: "Checking",
            streaming: true,
            runId: run1,
          }),
        ],
      }),
    });

    controller.openThread(ref1.threadId);
    expect(viewTimeline.current?.items).toHaveLength(2);

    // Live streaming delta from desktop updates incrementally
    runtime.pushThreadStreamItem(ref1, {
      kind: "event",
      sequence: 2,
      event: makeTurnItemUpdatedEvent(
        makeAssistantMessageItem({
          id: "a-1",
          threadId: ref1.threadId,
          ordinal: 2,
          text: "Checking tests...",
          streaming: true,
          runId: run1,
          updatedAt: "2026-06-20T00:02:05.000Z",
        }),
        "evt-2",
      ),
    });
    expect(viewTimeline.current).toEqual(controller.getState().activeThread.timeline);
    const assistant = viewTimeline.current?.items[1];
    expect(assistant?.kind === "assistant-message" && assistant.text).toBe("Checking tests...");

    // Start an in-flight older history load on thread 1, then switch to thread 2 mid-turn
    let resolveHistory!: (result: { readonly _tag: "loaded" }) => void;
    runtime.setHistoryHandler(
      ref1,
      () =>
        new Promise((resolve) => {
          resolveHistory = resolve;
        }),
    );
    const staleHistoryPromise = controller.loadEarlierHistory();

    runtime.pushThreadStreamItem(ref2, {
      kind: "snapshot",
      snapshotSequence: 1,
      projection: makeThreadProjection({
        threadId: "t-2",
        projectId: "proj-1",
        title: "Second thread",
        runtimeRequests: [makeRuntimeRequest({ id: "req-2", kind: "file-change" })],
        items: [
          makeUserMessageItem({
            id: "u-2",
            threadId: ref2.threadId,
            ordinal: 1,
            text: "Thread 2 prompt",
          }),
          makeApprovalRequestItem({
            id: "appr-2",
            requestId: "req-2",
            threadId: ref2.threadId,
            ordinal: 2,
            requestKind: "file-change",
            prompt: "Edit src/index.ts?",
          }),
        ],
      }),
    });

    controller.openThread(ref2.threadId);
    expect(runtime.activeThreadSubscriptionCount(ref1)).toBe(0);
    expect(runtime.activeThreadSubscriptionCount(ref2)).toBe(1);
    expect(controller.getState().activeThread.threadId).toBe("t-2");
    expect(controller.getState().activeThread.timeline?.pendingRequests[0]?.respondHint).toContain(
      "Loopy (Desktop)",
    );

    // Late event delivered on the old disposed subscription 0 must be rejected completely
    runtime.forceDeliverLateThreadEvent(0, {
      environmentId: FIXTURE_ENV_LOCAL,
      threadId: ref1.threadId,
      status: "live",
      projection: makeThreadProjection({
        threadId: "t-1",
        projectId: "proj-1",
        items: [
          makeAssistantMessageItem({
            id: "a-late",
            threadId: ref1.threadId,
            ordinal: 99,
            text: "SHOULD NEVER APPEAR IN THREAD 2",
            streaming: false,
          }),
        ],
      }),
      error: null,
      history: EMPTY_THREAD_HISTORY_META,
      sequence: 99,
    });
    expect(controller.getState().activeThread.threadId).toBe("t-2");
    expect(controller.getState().activeThread.timeline?.items.map((i) => i.itemId)).toEqual([
      "u-2",
      "appr-2",
    ]);

    // Resolving the superseded history request returns noop
    resolveHistory({ _tag: "loaded" });
    expect(await staleHistoryPromise).toEqual({ _tag: "noop" });

    controller.dispose();
  });

  it("handles hide, background turn progress, reopen, reconnect staleness, and ordered history without duplicates", async () => {
    const runtime = new FakeReadOnlyThreadsRuntime();
    const controller = createReadOnlyThreadsController({
      adapter: runtime.adapter,
      pathOptions,
      initialWorkspaceFolders: [{ path: "/Users/dev/loopy" }],
    });

    const viewTimeline: { current: ReadOnlyTimelineSnapshot | null } = { current: null };
    controller.subscribe((event) => {
      if (event.type === "active-thread-changed" && event.state.activeThread.kind === "ready") {
        viewTimeline.current = applyTimelineUpdatePatch(viewTimeline.current, event.timelineUpdate);
      }
    });

    runtime.setConnection({
      environmentId: FIXTURE_ENV_LOCAL,
      phase: "connected",
      error: null,
    });
    runtime.emitShell({
      environmentId: FIXTURE_ENV_LOCAL,
      status: "live",
      snapshot: makeShellSnapshot({
        projects: [
          makeProjectShell({ id: "proj-1", title: "loopy", workspaceRoot: "/Users/dev/loopy" }),
        ],
        threads: [makeThreadShell({ id: "t-1", projectId: "proj-1", title: "Turn lifecycle" })],
      }),
      error: null,
      generation: 1,
      removedAt: new Map(),
    });

    const ref1 = { environmentId: FIXTURE_ENV_LOCAL, threadId: ThreadId.make("t-1") };
    const run1 = RunId.make("run-1");
    runtime.pushThreadStreamItem(ref1, {
      kind: "snapshot",
      snapshotSequence: 1,
      hasMoreHistory: true,
      historyCursor: "page-1",
      latestLocalTurnOrdinal: 2,
      projection: makeThreadProjection({
        threadId: "t-1",
        projectId: "proj-1",
        items: [
          makeUserMessageItem({
            id: "u-2",
            threadId: ref1.threadId,
            ordinal: 10,
            text: "Start turn",
            runId: run1,
          }),
          makeAssistantMessageItem({
            id: "a-2",
            threadId: ref1.threadId,
            ordinal: 11,
            text: "Part 1",
            streaming: true,
            runId: run1,
          }),
        ],
      }),
    });

    controller.openThread(ref1.threadId);
    expect(runtime.activeThreadSubscriptionCount(ref1)).toBe(1);

    // Hide sidebar -> releases both shell and thread subscriptions while preserving logical selection
    controller.setViewVisible(false);
    expect(runtime.activeThreadSubscriptionCount(ref1)).toBe(0);
    expect(runtime.activeShellSubscriptionCount(FIXTURE_ENV_LOCAL)).toBe(0);

    // Turn progresses and completes on desktop while VS Code sidebar is hidden
    runtime.pushThreadStreamItem(ref1, {
      kind: "event",
      sequence: 2,
      event: makeTurnItemUpdatedEvent(
        makeAssistantMessageItem({
          id: "a-2",
          threadId: ref1.threadId,
          ordinal: 11,
          text: "Part 1 + Part 2 (done)",
          streaming: false,
          runId: run1,
          at: "2026-06-20T00:03:00.000Z",
        }),
        "evt-2",
      ),
    });

    // Reopen sidebar -> re-subscribes and catches up without missed or duplicate messages
    controller.setViewVisible(true);
    expect(runtime.activeThreadSubscriptionCount(ref1)).toBe(1);
    expect(viewTimeline.current).toEqual(controller.getState().activeThread.timeline);
    expect(viewTimeline.current?.items).toHaveLength(2);
    expect(
      viewTimeline.current?.items[1]?.kind === "assistant-message"
        ? viewTimeline.current.items[1].text
        : null,
    ).toBe("Part 1 + Part 2 (done)");

    // Temporary interruption marks timeline stale while keeping history readable
    runtime.setConnection({
      environmentId: FIXTURE_ENV_LOCAL,
      phase: "reconnecting",
      error: "Socket closed",
    });
    expect(controller.getState().activeThread.kind).toBe("ready");
    expect(controller.getState().activeThread.isStale).toBe(true);
    expect(controller.getState().activeThread.staleReason).toBe("reconnecting");
    expect(controller.getState().activeThread.timeline?.items).toHaveLength(2);

    // Recovering transport restores live freshness
    runtime.setConnection({
      environmentId: FIXTURE_ENV_LOCAL,
      phase: "connected",
      error: null,
    });
    expect(controller.getState().activeThread.isStale).toBe(false);
    expect(controller.getState().activeThread.freshness).toBe("live");

    // Loading earlier history through runtime boundary prepends without duplicates
    runtime.setHistoryHandler(ref1, async () => {
      runtime.applyThreadHistory(ref1, "page-1", {
        snapshotSequence: 2,
        items: [
          makeProjectedRow(
            makeUserMessageItem({
              id: "u-1",
              threadId: ref1.threadId,
              ordinal: 1,
              text: "Older turn",
            }),
            0,
          ),
        ],
        nextCursor: null,
        hasMoreHistory: false,
      });
      return { _tag: "loaded" };
    });
    expect(await controller.loadEarlierHistory()).toEqual({ _tag: "loaded" });
    expect(viewTimeline.current?.items.map((item) => item.itemId)).toEqual(["u-1", "u-2", "a-2"]);

    controller.dispose();
  });

  it("does not treat absence from a partial shell snapshot as deletion and distinguishes thread subscription failure", () => {
    const runtime = new FakeReadOnlyThreadsRuntime();
    const controller = createReadOnlyThreadsController({
      adapter: runtime.adapter,
      pathOptions,
      initialWorkspaceFolders: [{ path: "/Users/dev/loopy" }],
    });

    runtime.setConnection({
      environmentId: FIXTURE_ENV_LOCAL,
      phase: "connected",
      error: null,
    });
    runtime.emitShell({
      environmentId: FIXTURE_ENV_LOCAL,
      status: "live",
      snapshot: makeShellSnapshot({
        projects: [
          makeProjectShell({ id: "proj-1", title: "loopy", workspaceRoot: "/Users/dev/loopy" }),
        ],
        threads: [makeThreadShell({ id: "t-old", projectId: "proj-1", title: "Older thread" })],
      }),
      error: null,
      generation: 1,
      removedAt: new Map(),
    });

    const refOld = { environmentId: FIXTURE_ENV_LOCAL, threadId: ThreadId.make("t-old") };
    runtime.pushThreadStreamItem(refOld, {
      kind: "snapshot",
      snapshotSequence: 1,
      projection: makeThreadProjection({
        threadId: "t-old",
        projectId: "proj-1",
        title: "Older thread",
      }),
    });
    controller.openThread(refOld.threadId);
    expect(controller.getState().activeThread.kind).toBe("ready");

    // Partial shell snapshot omits t-old (for example older settled cut) -> must NOT mark deleted
    runtime.emitShell({
      environmentId: FIXTURE_ENV_LOCAL,
      status: "live",
      snapshot: makeShellSnapshot({
        projects: [
          makeProjectShell({ id: "proj-1", title: "loopy", workspaceRoot: "/Users/dev/loopy" }),
        ],
        threads: [],
        snapshotSequence: 2,
      }),
      error: null,
      generation: 2,
      removedAt: new Map(),
    });
    expect(controller.getState().activeThread.kind).toBe("ready");
    expect(controller.getState().activeThread.threadId).toBe("t-old");

    // Failed thread subscription while transport is connected reports subscription-error, not offline
    runtime.setThreadStatus(refOld, "cached", "Could not synchronize the thread.");
    expect(controller.getState().activeThread.kind).toBe("ready");
    expect(controller.getState().activeThread.staleReason).toBe("subscription-error");
    expect(controller.getState().activeThread.subscriptionError).toBe(
      "Could not synchronize the thread.",
    );

    // Authoritative deleted status from thread subscription marks deleted
    runtime.setThreadStatus(refOld, "deleted", null);
    expect(controller.getState().activeThread.kind).toBe("deleted");
    expect(controller.getState().activeThread.timeline).toBeNull();

    // Switching connected environment clears all previous environment state
    runtime.setConnection({
      environmentId: FIXTURE_ENV_OTHER,
      phase: "connected",
      error: null,
    });
    expect(controller.getState().activeThread.kind).toBe("none");
    expect(controller.getState().workspace.environmentId).toBe(FIXTURE_ENV_OTHER);
    expect(runtime.activeThreadSubscriptionCount()).toBe(0);

    controller.dispose();
  });

  it("supports multi-root checkout selection, backToThreadList disposal, and rejects mismatched restored projections", () => {
    const runtime = new FakeReadOnlyThreadsRuntime();
    const persisted: Array<ReturnType<typeof createPersistedThreadSelection> | null> = [];
    const controller = createReadOnlyThreadsController({
      adapter: runtime.adapter,
      pathOptions,
      initialWorkspaceFolders: [{ path: "/Users/dev/repo-a" }, { path: "/Users/dev/repo-b" }],
      onPersistedSelectionChange: (value) => persisted.push(value),
    });

    runtime.setConnection({
      environmentId: FIXTURE_ENV_LOCAL,
      phase: "connected",
      error: null,
    });
    runtime.emitShell({
      environmentId: FIXTURE_ENV_LOCAL,
      status: "live",
      snapshot: makeShellSnapshot({
        projects: [
          makeProjectShell({ id: "proj-a", title: "repo-a", workspaceRoot: "/Users/dev/repo-a" }),
          makeProjectShell({ id: "proj-b", title: "repo-b", workspaceRoot: "/Users/dev/repo-b" }),
        ],
        threads: [
          makeThreadShell({ id: "t-a", projectId: "proj-a", title: "Thread A" }),
          makeThreadShell({ id: "t-b", projectId: "proj-b", title: "Thread B" }),
        ],
      }),
      error: null,
      generation: 1,
      removedAt: new Map(),
    });

    expect(controller.getState().workspace.kind).toBe("ambiguous-checkout");
    expect(controller.getState().workspace.requiresCheckoutChoice).toBe(true);

    const checkoutA = controller
      .getState()
      .workspace.checkoutCandidates.find((c) => c.projectId === "proj-a")!;
    const checkoutB = controller
      .getState()
      .workspace.checkoutCandidates.find((c) => c.projectId === "proj-b")!;

    controller.selectCheckout(checkoutA.checkoutKey);
    expect(controller.getState().workspace.kind).toBe("ready");
    expect(controller.getState().workspace.threads.map((t) => t.threadId)).toEqual(["t-a"]);

    const refA = { environmentId: FIXTURE_ENV_LOCAL, threadId: ThreadId.make("t-a") };
    runtime.pushThreadStreamItem(refA, {
      kind: "snapshot",
      snapshotSequence: 1,
      projection: makeThreadProjection({ threadId: "t-a", projectId: "proj-a", title: "Thread A" }),
    });
    controller.openThread(refA.threadId);
    expect(runtime.activeThreadSubscriptionCount(refA)).toBe(1);

    for (let cycle = 0; cycle < 3; cycle++) {
      controller.setViewVisible(false);
      expect(runtime.activeShellSubscriptionCount(FIXTURE_ENV_LOCAL)).toBe(0);
      expect(runtime.activeThreadSubscriptionCount(refA)).toBe(0);
      expect(controller.getState().activeThread.timeline).toBeNull();
      controller.setWorkspaceFolders([
        { path: "/Users/dev/repo-a" },
        { path: "/Users/dev/repo-b" },
      ]);
      controller.setViewVisible(true);
      expect(controller.getState().workspace.activeCheckout?.checkoutKey).toBe(
        checkoutA.checkoutKey,
      );
      expect(controller.getState().activeThread.timeline?.threadId).toBe(refA.threadId);
      expect(runtime.activeShellSubscriptionCount(FIXTURE_ENV_LOCAL)).toBe(1);
      expect(runtime.activeThreadSubscriptionCount(refA)).toBe(1);
    }

    // Navigating back to the thread list releases the subscription and clears persisted selection
    controller.backToThreadList();
    expect(runtime.activeThreadSubscriptionCount(refA)).toBe(0);
    expect(controller.getState().activeThread.kind).toBe("none");
    expect(persisted.at(-1)).toBeNull();

    // Selecting checkout B drops checkout A and shows checkout B threads
    controller.openThread(refA.threadId);
    controller.selectCheckout(checkoutB.checkoutKey);
    expect(runtime.activeThreadSubscriptionCount(refA)).toBe(0);
    expect(controller.getState().activeThread.kind).toBe("none");
    expect(controller.getState().workspace.threads.map((t) => t.threadId)).toEqual(["t-b"]);

    // Restoring a thread whose loaded projection actually belongs to another worktree is rejected
    const staleSaved = createPersistedThreadSelection(checkoutB, ThreadId.make("t-wrong-wt"));
    const restoredController = createReadOnlyThreadsController({
      adapter: runtime.adapter,
      pathOptions,
      initialWorkspaceFolders: [{ path: "/Users/dev/repo-b" }],
      initialPersistedSelection: staleSaved,
      onPersistedSelectionChange: (value) => persisted.push(value),
    });
    const wrongWtRef = { environmentId: FIXTURE_ENV_LOCAL, threadId: ThreadId.make("t-wrong-wt") };
    runtime.pushThreadStreamItem(wrongWtRef, {
      kind: "snapshot",
      snapshotSequence: 1,
      projection: makeThreadProjection({
        threadId: "t-wrong-wt",
        projectId: "proj-b",
        worktreePath: "/Users/dev/repo-b-other-wt",
      }),
    });
    expect(restoredController.getState().activeThread.kind).toBe("none");
    expect(runtime.activeThreadSubscriptionCount(wrongWtRef)).toBe(0);
    expect(persisted.at(-1)).toBeNull();

    controller.dispose();
    restoredController.dispose();
  });
});
