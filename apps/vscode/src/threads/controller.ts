import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type { EnvironmentShellStatus } from "@t3tools/client-runtime/state/shell";
import type {
  EnvironmentThreadStatus,
  ThreadHistoryLoadEarlierResult,
} from "@t3tools/client-runtime/state/threads";

import {
  matchWorkspaceCheckouts,
  type MatchedCheckout,
  type WorkspaceCheckoutResolution,
  type WorkspaceFolderInput,
} from "./checkoutMatching.ts";
import type { PathNormalizationOptions } from "./paths.ts";
import type {
  LoadEarlierHistoryOptions,
  ReadOnlyThreadsRuntimeAdapter,
  RuntimeConnectionPhase,
  RuntimeConnectionSnapshot,
  RuntimeShellSnapshot,
  RuntimeSubscription,
  RuntimeThreadSnapshot,
} from "./runtimeBoundary.ts";
import {
  canRestoreThreadSelection,
  createPersistedThreadSelection,
  doesProjectionMatchCheckout,
  type PersistedThreadSelection,
} from "./selection.ts";
import {
  deriveCheckoutThreads,
  scopeShellSnapshot,
  type WorkspaceThreadSummary,
} from "./threadList.ts";
import {
  createReadOnlyTimelineProjector,
  diffTimelineSnapshots,
  type ReadOnlyTimelineProjector,
  type ReadOnlyTimelineSnapshot,
  type TimelineUpdatePatch,
} from "./timeline.ts";

export type DataFreshness = "live" | "synchronizing" | "stale";

export type StaleDataReason =
  | "offline"
  | "reconnecting"
  | "connection-error"
  | "subscription-error"
  | "cached";

export type WorkspaceViewKind =
  | "disconnected"
  | "offline"
  | "loading"
  | "subscription-error"
  | "empty-workspace"
  | "unsupported-workspace"
  | "no-matching-project"
  | "ambiguous-checkout"
  | "no-threads"
  | "ready";

export interface WorkspaceViewState {
  readonly kind: WorkspaceViewKind;
  readonly environmentId: EnvironmentId | null;
  readonly environmentLabel: string | null;
  readonly transportPhase: RuntimeConnectionPhase;
  readonly connectionError: string | null;
  readonly shellStatus: EnvironmentShellStatus | null;
  readonly subscriptionError: string | null;
  readonly freshness: DataFreshness;
  readonly isStale: boolean;
  readonly staleReason: StaleDataReason | null;
  readonly activeCheckout: MatchedCheckout | null;
  readonly checkoutCandidates: ReadonlyArray<MatchedCheckout>;
  readonly requiresCheckoutChoice: boolean;
  readonly threads: ReadonlyArray<WorkspaceThreadSummary>;
}

export type ActiveThreadViewKind =
  | "none"
  | "loading"
  | "offline"
  | "subscription-error"
  | "deleted"
  | "ready";

export interface ActiveThreadViewState {
  readonly kind: ActiveThreadViewKind;
  readonly environmentId: EnvironmentId | null;
  readonly threadId: ThreadId | null;
  readonly transportPhase: RuntimeConnectionPhase;
  readonly connectionError: string | null;
  readonly subscriptionStatus: EnvironmentThreadStatus | null;
  readonly subscriptionError: string | null;
  readonly freshness: DataFreshness;
  readonly isStale: boolean;
  readonly staleReason: StaleDataReason | null;
  readonly timeline: ReadOnlyTimelineSnapshot | null;
}

export interface ReadOnlyThreadsState {
  readonly viewVisible: boolean;
  readonly workspace: WorkspaceViewState;
  readonly activeThread: ActiveThreadViewState;
}

export type ReadOnlyThreadsControllerEvent =
  | {
      readonly type: "workspace-changed";
      readonly state: ReadOnlyThreadsState;
    }
  | {
      readonly type: "active-thread-changed";
      readonly state: ReadOnlyThreadsState;
      readonly timelineUpdate: TimelineUpdatePatch;
    };

export interface ReadOnlyThreadsControllerOptions {
  readonly adapter: ReadOnlyThreadsRuntimeAdapter;
  readonly pathOptions: PathNormalizationOptions;
  readonly initialWorkspaceFolders?: ReadonlyArray<WorkspaceFolderInput>;
  readonly initialPersistedSelection?: PersistedThreadSelection | null;
  readonly initialVisible?: boolean;
  readonly onPersistedSelectionChange?: (selection: PersistedThreadSelection | null) => void;
}

export interface ReadOnlyThreadsController {
  getState(): ReadOnlyThreadsState;
  subscribe(listener: (event: ReadOnlyThreadsControllerEvent) => void): RuntimeSubscription;
  setWorkspaceFolders(folders: ReadonlyArray<WorkspaceFolderInput>): void;
  setViewVisible(visible: boolean): void;
  selectCheckout(checkoutKey: string): void;
  openThread(threadId: ThreadId): void;
  backToThreadList(): void;
  loadEarlierHistory(options?: LoadEarlierHistoryOptions): Promise<ThreadHistoryLoadEarlierResult>;
  dispose(): void;
}

const DISCONNECTED_CONNECTION: RuntimeConnectionSnapshot = {
  environmentId: null,
  environmentLabel: null,
  phase: "disconnected",
  error: null,
};

function isTransportInterrupted(phase: RuntimeConnectionPhase): boolean {
  return (
    phase === "offline" ||
    phase === "reconnecting" ||
    phase === "error" ||
    phase === "unsupported" ||
    phase === "disconnected"
  );
}

function deriveFreshness(input: {
  readonly transportPhase: RuntimeConnectionPhase;
  readonly subscriptionStatus: EnvironmentShellStatus | EnvironmentThreadStatus | null;
  readonly subscriptionError: string | null;
}): { readonly freshness: DataFreshness; readonly staleReason: StaleDataReason | null } {
  const { transportPhase, subscriptionStatus, subscriptionError } = input;
  if (transportPhase === "offline") {
    return { freshness: "stale", staleReason: "offline" };
  }
  if (transportPhase === "reconnecting") {
    return { freshness: "stale", staleReason: "reconnecting" };
  }
  if (
    transportPhase === "error" ||
    transportPhase === "unsupported" ||
    transportPhase === "disconnected"
  ) {
    return { freshness: "stale", staleReason: "connection-error" };
  }
  // Transport is healthy; keep subscription failures distinct from reconnect/offline states.
  if (subscriptionError !== null) {
    return { freshness: "stale", staleReason: "subscription-error" };
  }
  if (transportPhase === "connected" && subscriptionStatus === "live") {
    return { freshness: "live", staleReason: null };
  }
  if (transportPhase === "connecting" || subscriptionStatus === "synchronizing") {
    return { freshness: "synchronizing", staleReason: null };
  }
  return { freshness: "stale", staleReason: "cached" };
}

function checkoutResolutionMatches(
  left: WorkspaceCheckoutResolution | null,
  right: WorkspaceCheckoutResolution | null,
): boolean {
  return (
    left?.kind === right?.kind &&
    left?.activeCheckout?.checkoutKey === right?.activeCheckout?.checkoutKey &&
    left?.requiresChoice === right?.requiresChoice
  );
}

/**
 * Coordinates workspace checkout matching, thread selection, read-only timeline
 * projections, and shared-runtime subscription lifecycles with stale-event guards.
 */
export function createReadOnlyThreadsController(
  options: ReadOnlyThreadsControllerOptions,
): ReadOnlyThreadsController {
  const { adapter, pathOptions, onPersistedSelectionChange } = options;
  const listeners = new Set<(event: ReadOnlyThreadsControllerEvent) => void>();

  let disposed = false;
  let viewVisible = options.initialVisible ?? true;
  let workspaceFolders: ReadonlyArray<WorkspaceFolderInput> = [
    ...(options.initialWorkspaceFolders ?? []),
  ];
  let persistedSelection: PersistedThreadSelection | null =
    options.initialPersistedSelection ?? null;

  let connection: RuntimeConnectionSnapshot = DISCONNECTED_CONNECTION;
  let shellSnapshot: RuntimeShellSnapshot | null = null;
  let scopedShell: {
    readonly projects: ReadonlyArray<EnvironmentProject>;
    readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  } | null = null;
  let selectedCheckoutKey: string | null = null;
  let checkoutResolution: WorkspaceCheckoutResolution | null = null;
  let checkoutThreads: ReadonlyArray<WorkspaceThreadSummary> = [];

  let selectedThread: ScopedThreadRef | null = null;
  let threadSnapshot: RuntimeThreadSnapshot | null = null;
  let timelineProjector: ReadOnlyTimelineProjector = createReadOnlyTimelineProjector();
  let lastTimelineSnapshot: ReadOnlyTimelineSnapshot | null = null;

  let connectionSub: RuntimeSubscription | null = null;
  let shellSub: RuntimeSubscription | null = null;
  let threadSub: RuntimeSubscription | null = null;

  // Monotonic tokens drop callbacks from disposed subscriptions or superseded async requests.
  let shellToken = 0;
  let threadToken = 0;
  let historyRequestToken = 0;

  let currentState: ReadOnlyThreadsState = buildState();

  function buildWorkspaceState(): WorkspaceViewState {
    const environmentId = connection.environmentId;
    const environmentLabel = connection.environmentLabel ?? null;
    const shellStatus = shellSnapshot?.status ?? null;
    const subscriptionError = shellSnapshot?.error ?? null;
    const { freshness, staleReason } = deriveFreshness({
      transportPhase: connection.phase,
      subscriptionStatus: shellStatus,
      subscriptionError,
    });

    if (environmentId === null || connection.phase === "disconnected") {
      return {
        kind: "disconnected",
        environmentId: null,
        environmentLabel: null,
        transportPhase: connection.phase,
        connectionError: connection.error,
        shellStatus: null,
        subscriptionError: null,
        freshness: "stale",
        isStale: true,
        staleReason: "connection-error",
        activeCheckout: null,
        checkoutCandidates: [],
        requiresCheckoutChoice: false,
        threads: [],
      };
    }

    if (scopedShell === null) {
      let kind: WorkspaceViewKind;
      if (isTransportInterrupted(connection.phase)) {
        kind = "offline";
      } else if (subscriptionError !== null) {
        kind = "subscription-error";
      } else {
        kind = "loading";
      }
      return {
        kind,
        environmentId,
        environmentLabel,
        transportPhase: connection.phase,
        connectionError: connection.error,
        shellStatus,
        subscriptionError,
        freshness,
        isStale: freshness === "stale",
        staleReason,
        activeCheckout: null,
        checkoutCandidates: [],
        requiresCheckoutChoice: false,
        threads: [],
      };
    }

    const resolution = checkoutResolution;
    let kind: WorkspaceViewKind;
    if (resolution === null || resolution.kind === "no-matching-project") {
      kind = "no-matching-project";
    } else if (resolution.kind === "empty-workspace") {
      kind = "empty-workspace";
    } else if (resolution.kind === "unsupported-workspace") {
      kind = "unsupported-workspace";
    } else if (resolution.kind === "ambiguous" && resolution.requiresChoice) {
      kind = "ambiguous-checkout";
    } else {
      kind = checkoutThreads.length > 0 ? "ready" : "no-threads";
    }

    return {
      kind,
      environmentId,
      environmentLabel,
      transportPhase: connection.phase,
      connectionError: connection.error,
      shellStatus,
      subscriptionError,
      freshness,
      isStale: freshness === "stale",
      staleReason,
      activeCheckout: resolution?.activeCheckout ?? null,
      checkoutCandidates: resolution?.candidates ?? [],
      requiresCheckoutChoice: resolution?.requiresChoice ?? false,
      threads: checkoutThreads,
    };
  }

  function buildActiveThreadState(): ActiveThreadViewState {
    if (selectedThread === null) {
      return {
        kind: "none",
        environmentId: null,
        threadId: null,
        transportPhase: connection.phase,
        connectionError: connection.error,
        subscriptionStatus: null,
        subscriptionError: null,
        freshness: "live",
        isStale: false,
        staleReason: null,
        timeline: null,
      };
    }

    const subscriptionStatus = threadSnapshot?.status ?? null;
    const subscriptionError = threadSnapshot?.error ?? null;
    const { freshness, staleReason } = deriveFreshness({
      transportPhase: connection.phase,
      subscriptionStatus,
      subscriptionError,
    });

    let kind: ActiveThreadViewKind;
    if (subscriptionStatus === "deleted") {
      kind = "deleted";
    } else if (lastTimelineSnapshot !== null) {
      kind = "ready";
    } else if (isTransportInterrupted(connection.phase)) {
      kind = "offline";
    } else if (subscriptionError !== null) {
      kind = "subscription-error";
    } else {
      kind = "loading";
    }

    return {
      kind,
      environmentId: selectedThread.environmentId,
      threadId: selectedThread.threadId,
      transportPhase: connection.phase,
      connectionError: connection.error,
      subscriptionStatus,
      subscriptionError,
      freshness,
      isStale: freshness === "stale",
      staleReason,
      timeline: kind === "deleted" ? null : lastTimelineSnapshot,
    };
  }

  function buildState(): ReadOnlyThreadsState {
    return {
      viewVisible,
      workspace: buildWorkspaceState(),
      activeThread: buildActiveThreadState(),
    };
  }

  function emit(event: ReadOnlyThreadsControllerEvent): void {
    if (disposed) return;
    for (const listener of Array.from(listeners)) {
      listener(event);
    }
  }

  function emitWorkspaceChanged(): void {
    currentState = buildState();
    emit({ type: "workspace-changed", state: currentState });
  }

  function emitActiveThreadChanged(timelineUpdate: TimelineUpdatePatch): void {
    currentState = buildState();
    emit({ type: "active-thread-changed", state: currentState, timelineUpdate });
  }

  function releaseShellSubscription(): void {
    shellToken += 1;
    if (shellSub !== null) {
      const sub = shellSub;
      shellSub = null;
      sub.dispose();
    }
  }

  function releaseThreadSubscription(): void {
    threadToken += 1;
    historyRequestToken += 1;
    if (threadSub !== null) {
      const sub = threadSub;
      threadSub = null;
      sub.dispose();
    }
  }

  function dropTimeline(): void {
    threadSnapshot = null;
    lastTimelineSnapshot = null;
    timelineProjector = createReadOnlyTimelineProjector();
  }

  function clearSelectedThread(clearPersisted: boolean): boolean {
    const hadSelection = selectedThread !== null || lastTimelineSnapshot !== null;
    releaseThreadSubscription();
    selectedThread = null;
    dropTimeline();
    if (clearPersisted && persistedSelection !== null) {
      persistedSelection = null;
      onPersistedSelectionChange?.(null);
    }
    return hadSelection;
  }

  function ensureThreadSubscription(): void {
    if (disposed || !viewVisible || selectedThread === null || threadSub !== null) return;
    const ref = selectedThread;
    const token = ++threadToken;
    historyRequestToken += 1;

    const sub = adapter.subscribeThread(ref, (snapshot) => {
      if (
        disposed ||
        !viewVisible ||
        token !== threadToken ||
        selectedThread === null ||
        snapshot.environmentId !== selectedThread.environmentId ||
        snapshot.threadId !== selectedThread.threadId
      ) {
        return;
      }

      const activeCheckout = checkoutResolution?.activeCheckout ?? null;
      if (
        snapshot.projection !== null &&
        activeCheckout !== null &&
        !doesProjectionMatchCheckout(snapshot.projection, activeCheckout, pathOptions)
      ) {
        // Reject threads that belong to another checkout (for example a stale restored id).
        clearSelectedThread(true);
        emitActiveThreadChanged({ kind: "noop" });
        return;
      }

      threadSnapshot = snapshot;

      if (snapshot.status === "deleted") {
        lastTimelineSnapshot = null;
        emitActiveThreadChanged({ kind: "noop" });
        return;
      }

      if (snapshot.projection === null) {
        emitActiveThreadChanged({ kind: "noop" });
        return;
      }

      const nextTimeline = timelineProjector.project({
        environmentId: snapshot.environmentId,
        projection: snapshot.projection,
        sequence: snapshot.sequence,
        history: snapshot.history,
        environmentLabel: connection.environmentLabel ?? null,
      });
      const patch = diffTimelineSnapshots(lastTimelineSnapshot, nextTimeline);
      lastTimelineSnapshot = nextTimeline;
      emitActiveThreadChanged(patch);
    });
    if (disposed || !viewVisible || token !== threadToken) {
      sub.dispose();
      return;
    }
    threadSub = sub;
  }

  function ensureShellSubscription(): void {
    if (disposed || !viewVisible || connection.environmentId === null || shellSub !== null) return;
    const environmentId = connection.environmentId;
    const token = ++shellToken;

    const sub = adapter.subscribeShell(environmentId, (snapshot) => {
      if (
        disposed ||
        !viewVisible ||
        token !== shellToken ||
        snapshot.environmentId !== connection.environmentId
      ) {
        return;
      }
      shellSnapshot = snapshot;
      scopedShell =
        snapshot.snapshot === null ? null : scopeShellSnapshot(environmentId, snapshot.snapshot);
      reconcileWorkspaceAndSelection();
    });
    if (disposed || !viewVisible || token !== shellToken) {
      sub.dispose();
      return;
    }
    shellSub = sub;
  }

  function reconcileWorkspaceAndSelection(): void {
    const previousResolution = checkoutResolution;
    const previousCheckoutKey = previousResolution?.activeCheckout?.checkoutKey ?? null;

    if (connection.environmentId === null || scopedShell === null) {
      checkoutResolution = null;
      checkoutThreads = [];
      if (connection.environmentId === null) {
        clearSelectedThread(false);
      }
      emitWorkspaceChanged();
      return;
    }

    const nextResolution = matchWorkspaceCheckouts({
      environmentId: connection.environmentId,
      workspaceFolders,
      projects: scopedShell.projects,
      threads: scopedShell.threads,
      pathOptions,
      preferredCheckoutKey: selectedCheckoutKey,
    });

    if (
      selectedCheckoutKey !== null &&
      !nextResolution.candidates.some((candidate) => candidate.checkoutKey === selectedCheckoutKey)
    ) {
      selectedCheckoutKey = null;
    }

    checkoutResolution = nextResolution;
    const activeCheckout = nextResolution.activeCheckout;
    checkoutThreads =
      activeCheckout === null
        ? []
        : deriveCheckoutThreads({
            activeCheckout,
            threads: scopedShell.threads,
            pathOptions,
          });

    const nextCheckoutKey = activeCheckout?.checkoutKey ?? null;
    let activeThreadCleared = false;

    if (selectedThread !== null) {
      const stillSameEnvironment = selectedThread.environmentId === connection.environmentId;
      const stillSameCheckout =
        activeCheckout !== null &&
        (previousCheckoutKey === null || previousCheckoutKey === nextCheckoutKey);

      // A partial shell snapshot omits older settled threads, so absence from `checkoutThreads`
      // never clears a selection. Only a workspace/checkout/environment change or a loaded
      // projection mismatch does.
      const loadedProjectionMismatch =
        activeCheckout !== null &&
        threadSnapshot?.projection != null &&
        !doesProjectionMatchCheckout(threadSnapshot.projection, activeCheckout, pathOptions);

      if (!stillSameEnvironment || !stillSameCheckout || loadedProjectionMismatch) {
        activeThreadCleared = clearSelectedThread(false);
      }
    }

    if (
      selectedThread === null &&
      activeCheckout !== null &&
      canRestoreThreadSelection(persistedSelection, connection.environmentId, activeCheckout)
    ) {
      selectedThread = {
        environmentId: connection.environmentId,
        threadId: persistedSelection.threadId,
      };
      threadSnapshot = null;
      lastTimelineSnapshot = null;
      timelineProjector = createReadOnlyTimelineProjector();
    }

    emitWorkspaceChanged();

    if (activeThreadCleared) {
      emitActiveThreadChanged({ kind: "noop" });
    } else if (selectedThread !== null) {
      ensureThreadSubscription();
    }

    if (
      !activeThreadCleared &&
      selectedThread !== null &&
      !checkoutResolutionMatches(previousResolution, nextResolution)
    ) {
      emitActiveThreadChanged({ kind: "noop" });
    }
  }

  function handleConnectionSnapshot(next: RuntimeConnectionSnapshot): void {
    if (disposed) return;
    const previousEnvironmentId = connection.environmentId;
    connection = next;

    if (next.environmentId !== previousEnvironmentId) {
      releaseShellSubscription();
      clearSelectedThread(false);
      shellSnapshot = null;
      scopedShell = null;
      selectedCheckoutKey = null;
      checkoutResolution = null;
      checkoutThreads = [];
      emitWorkspaceChanged();
      emitActiveThreadChanged({ kind: "noop" });
      if (next.environmentId !== null && viewVisible) {
        ensureShellSubscription();
      }
      return;
    }

    emitWorkspaceChanged();
    if (selectedThread !== null) {
      emitActiveThreadChanged({ kind: "noop" });
    }
  }

  connectionSub = adapter.subscribeConnection(handleConnectionSnapshot);
  if (viewVisible && connection.environmentId !== null) {
    ensureShellSubscription();
  }

  return {
    getState() {
      return currentState;
    },

    subscribe(listener) {
      if (disposed) {
        return { dispose() {} };
      }
      listeners.add(listener);
      return {
        dispose() {
          listeners.delete(listener);
        },
      };
    },

    setWorkspaceFolders(folders) {
      if (disposed) return;
      workspaceFolders = [...folders];
      reconcileWorkspaceAndSelection();
    },

    setViewVisible(visible) {
      if (disposed || viewVisible === visible) return;
      viewVisible = visible;
      if (!visible) {
        releaseThreadSubscription();
        releaseShellSubscription();
        dropTimeline();
        emitWorkspaceChanged();
        return;
      }
      emitWorkspaceChanged();
      if (connection.environmentId !== null) {
        ensureShellSubscription();
      }
      if (selectedThread !== null) {
        ensureThreadSubscription();
      }
    },

    selectCheckout(checkoutKey) {
      if (disposed || checkoutResolution === null) return;
      if (
        !checkoutResolution.candidates.some((candidate) => candidate.checkoutKey === checkoutKey)
      ) {
        return;
      }
      if (
        selectedCheckoutKey === checkoutKey &&
        checkoutResolution.activeCheckout?.checkoutKey === checkoutKey
      ) {
        return;
      }
      selectedCheckoutKey = checkoutKey;
      clearSelectedThread(false);
      reconcileWorkspaceAndSelection();
    },

    openThread(threadId) {
      if (disposed) return;
      const activeCheckout = checkoutResolution?.activeCheckout ?? null;
      if (connection.environmentId === null || activeCheckout === null) {
        return;
      }
      if (
        selectedThread !== null &&
        selectedThread.environmentId === connection.environmentId &&
        selectedThread.threadId === threadId
      ) {
        ensureThreadSubscription();
        return;
      }

      clearSelectedThread(false);
      selectedThread = {
        environmentId: connection.environmentId,
        threadId,
      };
      persistedSelection = createPersistedThreadSelection(activeCheckout, threadId);
      onPersistedSelectionChange?.(persistedSelection);

      emitActiveThreadChanged({ kind: "noop" });
      ensureThreadSubscription();
    },

    backToThreadList() {
      if (disposed) return;
      const cleared = clearSelectedThread(true);
      if (cleared) {
        emitActiveThreadChanged({ kind: "noop" });
      }
    },

    async loadEarlierHistory(loadOptions) {
      if (disposed || selectedThread === null) {
        return { _tag: "noop" };
      }
      const target = selectedThread;
      const requestToken = historyRequestToken;
      const result = await adapter.loadEarlierHistory(target, loadOptions);
      if (
        disposed ||
        requestToken !== historyRequestToken ||
        selectedThread === null ||
        selectedThread.environmentId !== target.environmentId ||
        selectedThread.threadId !== target.threadId
      ) {
        return { _tag: "noop" };
      }
      return result;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      releaseThreadSubscription();
      releaseShellSubscription();
      if (connectionSub !== null) {
        const sub = connectionSub;
        connectionSub = null;
        sub.dispose();
      }
      listeners.clear();
    },
  };
}
