import {
  EnvironmentId,
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderInstanceId,
  ProviderSessionId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
  type OrchestrationProjectShell,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2Run,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2ShellSnapshot,
  type OrchestrationV2ThreadHistoryPage,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2ThreadStreamItem,
  type OrchestrationV2TurnItem,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import {
  applyThreadHistoryPage,
  applyThreadStreamItem,
  initialThreadStreamState,
  type ThreadStreamState,
} from "@t3tools/client-runtime/state/thread-stream";
import { EMPTY_THREAD_HISTORY_META } from "@t3tools/client-runtime/state/thread-history-merge";
import type {
  EnvironmentThreadStatus,
  ThreadHistoryLoadEarlierResult,
} from "@t3tools/client-runtime/state/threads";
import * as DateTime from "effect/DateTime";

import type {
  LoadEarlierHistoryOptions,
  ReadOnlyThreadsRuntimeAdapter,
  RuntimeConnectionSnapshot,
  RuntimeShellSnapshot,
  RuntimeSubscription,
  RuntimeThreadSnapshot,
} from "./runtimeBoundary.ts";

export const FIXTURE_ENV_LOCAL = EnvironmentId.make("env-local");
export const FIXTURE_ENV_OTHER = EnvironmentId.make("env-other");
export const FIXTURE_PROVIDER_ID = ProviderInstanceId.make("replay");
export const FIXTURE_SESSION_ID = ProviderSessionId.make("session-1");

export function utc(iso: string): DateTime.Utc {
  return DateTime.makeUnsafe(iso);
}

export function makeProjectShell(overrides: {
  readonly id: string;
  readonly title: string;
  readonly workspaceRoot: string;
  readonly archivedAt?: string | null;
}): OrchestrationProjectShell {
  return {
    id: ProjectId.make(overrides.id),
    title: overrides.title,
    workspaceRoot: overrides.workspaceRoot,
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    archivedAt: overrides.archivedAt ?? null,
    createdAt: "2026-06-20T00:00:00.000Z",
    updatedAt: "2026-06-20T00:00:00.000Z",
  };
}

export function makeThreadShell(overrides: {
  readonly id: string;
  readonly projectId: string;
  readonly title?: string;
  readonly worktreePath?: string | null;
  readonly branch?: string | null;
  readonly status?: OrchestrationV2ThreadShell["status"];
  readonly activeRunId?: string | null;
  readonly latestRunId?: string | null;
  readonly updatedAt?: string;
  readonly createdAt?: string;
  readonly latestUserMessageAt?: string | null;
  readonly archivedAt?: string | null;
  readonly deletedAt?: string | null;
  readonly pendingRuntimeRequest?: OrchestrationV2ThreadShell["pendingRuntimeRequest"];
  readonly latestVisibleMessage?: OrchestrationV2ThreadShell["latestVisibleMessage"];
  readonly lineage?: OrchestrationV2ThreadShell["lineage"];
  readonly lastError?: string | null;
}): OrchestrationV2ThreadShell {
  const id = ThreadId.make(overrides.id);
  const created = utc(overrides.createdAt ?? "2026-06-20T00:00:00.000Z");
  const updated = utc(overrides.updatedAt ?? "2026-06-20T00:00:00.000Z");
  return {
    id,
    projectId: ProjectId.make(overrides.projectId),
    title: overrides.title ?? "Thread",
    providerInstanceId: FIXTURE_PROVIDER_ID,
    modelSelection: { instanceId: FIXTURE_PROVIDER_ID, model: "replay-dev" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: overrides.branch ?? null,
    worktreePath: overrides.worktreePath ?? null,
    activeProviderThreadId: null,
    lineage: overrides.lineage ?? {
      rootThreadId: id,
      parentThreadId: null,
      relationshipToParent: null,
    },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    latestRunId:
      overrides.latestRunId !== undefined
        ? overrides.latestRunId === null
          ? null
          : RunId.make(overrides.latestRunId)
        : null,
    activeRunId:
      overrides.activeRunId !== undefined
        ? overrides.activeRunId === null
          ? null
          : RunId.make(overrides.activeRunId)
        : null,
    status: overrides.status ?? "idle",
    lastError: overrides.lastError ?? null,
    pendingRuntimeRequest: overrides.pendingRuntimeRequest ?? null,
    latestVisibleMessage: overrides.latestVisibleMessage ?? null,
    latestUserMessageAt:
      overrides.latestUserMessageAt !== undefined
        ? overrides.latestUserMessageAt === null
          ? null
          : utc(overrides.latestUserMessageAt)
        : null,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [],
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: created,
    updatedAt: updated,
    archivedAt: overrides.archivedAt ? utc(overrides.archivedAt) : null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: overrides.deletedAt ? utc(overrides.deletedAt) : null,
  };
}

export function makeShellSnapshot(input: {
  readonly projects: ReadonlyArray<OrchestrationProjectShell>;
  readonly threads: ReadonlyArray<OrchestrationV2ThreadShell>;
  readonly snapshotSequence?: number;
}): OrchestrationV2ShellSnapshot {
  return {
    schemaVersion: 1,
    snapshotSequence: input.snapshotSequence ?? 1,
    projects: [...input.projects],
    threads: [...input.threads],
    archivedThreads: [],
  };
}

export function makeTurnItemBase(input: {
  readonly id: string;
  readonly threadId: ThreadId;
  readonly ordinal: number;
  readonly runId?: RunId | null;
  readonly status?: OrchestrationV2TurnItem["status"];
  readonly at?: string;
  readonly updatedAt?: string;
}) {
  const started = utc(input.at ?? "2026-06-20T00:01:00.000Z");
  const updated = utc(input.updatedAt ?? input.at ?? "2026-06-20T00:01:00.000Z");
  return {
    id: TurnItemId.make(input.id),
    threadId: input.threadId,
    runId: input.runId ?? null,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: input.ordinal,
    status: input.status ?? ("completed" as const),
    title: null,
    startedAt: started,
    completedAt: input.status === "running" || input.status === "waiting" ? null : updated,
    updatedAt: updated,
  };
}

export function makeUserMessageItem(input: {
  readonly id: string;
  readonly threadId: ThreadId;
  readonly ordinal: number;
  readonly text: string;
  readonly runId?: RunId | null;
  readonly at?: string;
}): OrchestrationV2TurnItem {
  return {
    ...makeTurnItemBase(input),
    type: "user_message",
    createdBy: "user",
    creationSource: "web",
    messageId: MessageId.make(`msg-${input.id}`),
    inputIntent: "turn_start",
    text: input.text,
    attachments: [],
  };
}

export function makeAssistantMessageItem(input: {
  readonly id: string;
  readonly threadId: ThreadId;
  readonly ordinal: number;
  readonly text: string;
  readonly streaming: boolean;
  readonly runId?: RunId | null;
  readonly at?: string;
  readonly updatedAt?: string;
}): OrchestrationV2TurnItem {
  return {
    ...makeTurnItemBase({
      ...input,
      status: input.streaming ? "running" : "completed",
    }),
    type: "assistant_message",
    messageId: MessageId.make(`msg-${input.id}`),
    text: input.text,
    streaming: input.streaming,
  };
}

export function makeCommandItem(input: {
  readonly id: string;
  readonly threadId: ThreadId;
  readonly ordinal: number;
  readonly command: string;
  readonly status?: OrchestrationV2TurnItem["status"];
  readonly output?: string;
  readonly exitCode?: number;
  readonly outputOmitted?: boolean;
  readonly runId?: RunId | null;
  readonly at?: string;
}): OrchestrationV2TurnItem {
  return {
    ...makeTurnItemBase(input),
    type: "command_execution",
    input: input.command,
    ...(input.output !== undefined ? { output: input.output } : {}),
    ...(input.exitCode !== undefined ? { exitCode: input.exitCode } : {}),
    ...(input.outputOmitted !== undefined ? { outputOmitted: input.outputOmitted } : {}),
  };
}

export function makeApprovalRequestItem(input: {
  readonly id: string;
  readonly requestId: string;
  readonly threadId: ThreadId;
  readonly ordinal: number;
  readonly requestKind?: "command" | "file-change" | "file-read";
  readonly prompt?: string;
  readonly reason?: string;
  readonly status?: OrchestrationV2TurnItem["status"];
  readonly runId?: RunId | null;
  readonly at?: string;
}): OrchestrationV2TurnItem {
  return {
    ...makeTurnItemBase({ ...input, status: input.status ?? "waiting" }),
    type: "approval_request",
    requestId: RuntimeRequestId.make(input.requestId),
    requestKind: input.requestKind ?? "command",
    ...(input.prompt !== undefined ? { prompt: input.prompt } : {}),
    ...(input.reason !== undefined ? { reason: input.reason } : {}),
  };
}

export function makeUserInputRequestItem(input: {
  readonly id: string;
  readonly requestId: string;
  readonly threadId: ThreadId;
  readonly ordinal: number;
  readonly header?: string;
  readonly question: string;
  readonly status?: OrchestrationV2TurnItem["status"];
  readonly runId?: RunId | null;
  readonly at?: string;
}): OrchestrationV2TurnItem {
  return {
    ...makeTurnItemBase({ ...input, status: input.status ?? "waiting" }),
    type: "user_input_request",
    requestId: RuntimeRequestId.make(input.requestId),
    questions: [
      {
        id: "q-1",
        header: input.header ?? "Confirm",
        question: input.question,
        options: [
          { label: "Yes", description: "Continue" },
          { label: "No", description: "Cancel" },
        ],
      },
    ],
  };
}

export function makeRuntimeRequest(input: {
  readonly id: string;
  readonly kind: OrchestrationV2RuntimeRequest["kind"];
  readonly status?: OrchestrationV2RuntimeRequest["status"];
  readonly answers?: Record<string, string>;
  readonly at?: string;
}): OrchestrationV2RuntimeRequest {
  const timestamp = utc(input.at ?? "2026-06-20T00:01:30.000Z");
  return {
    id: RuntimeRequestId.make(input.id),
    nodeId: NodeId.make(`node-${input.id}`),
    providerTurnId: null,
    nativeRequestRef: null,
    kind: input.kind,
    status: input.status ?? "pending",
    responseCapability: { type: "live", providerSessionId: FIXTURE_SESSION_ID },
    ...(input.answers !== undefined ? { answers: input.answers } : {}),
    createdAt: timestamp,
    resolvedAt: input.status === "resolved" ? timestamp : null,
  };
}

export function makeRun(input: {
  readonly id: string;
  readonly threadId: ThreadId;
  readonly ordinal?: number;
  readonly status: OrchestrationV2Run["status"];
  readonly at?: string;
}): OrchestrationV2Run {
  const timestamp = utc(input.at ?? "2026-06-20T00:01:00.000Z");
  return {
    id: RunId.make(input.id),
    threadId: input.threadId,
    ordinal: input.ordinal ?? 1,
    providerInstanceId: FIXTURE_PROVIDER_ID,
    modelSelection: { instanceId: FIXTURE_PROVIDER_ID, model: "replay-dev" },
    providerThreadId: null,
    userMessageId: MessageId.make(`msg-run-${input.id}`),
    rootNodeId: null,
    activeAttemptId: null,
    status: input.status,
    requestedAt: timestamp,
    startedAt: timestamp,
    completedAt: input.status === "completed" || input.status === "failed" ? timestamp : null,
    checkpointId: null,
    contextHandoffId: null,
  };
}

export function makeProjectedRow(
  item: OrchestrationV2TurnItem,
  position: number,
): OrchestrationV2ProjectedTurnItem {
  return {
    position,
    visibility: "local",
    sourceThreadId: item.threadId,
    sourceItemId: item.id,
    item,
  };
}

export function makeThreadProjection(input: {
  readonly threadId: string;
  readonly projectId: string;
  readonly title?: string;
  readonly worktreePath?: string | null;
  readonly branch?: string | null;
  readonly items?: ReadonlyArray<OrchestrationV2TurnItem>;
  readonly runs?: ReadonlyArray<OrchestrationV2Run>;
  readonly runtimeRequests?: ReadonlyArray<OrchestrationV2RuntimeRequest>;
  readonly updatedAt?: string;
}): OrchestrationV2ThreadProjection {
  const threadId = ThreadId.make(input.threadId);
  const timestamp = utc(input.updatedAt ?? "2026-06-20T00:02:00.000Z");
  const items = input.items ?? [];
  return {
    thread: {
      id: threadId,
      projectId: ProjectId.make(input.projectId),
      title: input.title ?? "Thread",
      providerInstanceId: FIXTURE_PROVIDER_ID,
      modelSelection: { instanceId: FIXTURE_PROVIDER_ID, model: "replay-dev" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: input.branch ?? null,
      worktreePath: input.worktreePath ?? null,
      activeProviderThreadId: null,
      lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
      forkedFrom: null,
      createdBy: "user",
      creationSource: "web",
      createdAt: timestamp,
      updatedAt: timestamp,
      archivedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
      deletedAt: null,
    },
    runs: [...(input.runs ?? [])],
    attempts: [],
    nodes: [],
    subagents: [],
    providerSessions: [],
    providerThreads: [],
    providerTurns: [],
    runtimeRequests: [...(input.runtimeRequests ?? [])],
    messages: [],
    plans: [],
    turnItems: [...items],
    checkpointScopes: [],
    checkpoints: [],
    contextHandoffs: [],
    contextTransfers: [],
    visibleTurnItems: items.map((item, index) => makeProjectedRow(item, index)),
    updatedAt: timestamp,
  };
}

export function makeTurnItemUpdatedEvent(
  item: OrchestrationV2TurnItem,
  eventId: string,
  at = "2026-06-20T00:03:00.000Z",
): OrchestrationV2DomainEvent {
  return {
    id: EventId.make(eventId),
    threadId: item.threadId,
    occurredAt: utc(at),
    type: "turn-item.updated",
    payload: item,
  };
}

interface ThreadSubscriptionRecord {
  readonly ref: ScopedThreadRef;
  readonly listener: (snapshot: RuntimeThreadSnapshot) => void;
  disposed: boolean;
}

interface ShellSubscriptionRecord {
  readonly environmentId: EnvironmentId;
  readonly listener: (snapshot: RuntimeShellSnapshot) => void;
  disposed: boolean;
}

/**
 * Deterministic offline fake of the `ReadOnlyThreadsRuntimeAdapter` boundary.
 * Uses Loopy's real `applyThreadStreamItem` and `applyThreadHistoryPage` reducers
 * and records every subscription and disposal for strict lifecycle assertions.
 */
export class FakeReadOnlyThreadsRuntime {
  private connection: RuntimeConnectionSnapshot = {
    environmentId: null,
    environmentLabel: null,
    phase: "disconnected",
    error: null,
  };
  private readonly connectionListeners = new Set<(snapshot: RuntimeConnectionSnapshot) => void>();
  private readonly shellStates = new Map<EnvironmentId, RuntimeShellSnapshot>();
  private readonly shellSubs: ShellSubscriptionRecord[] = [];
  private readonly threadStreams = new Map<string, ThreadStreamState>();
  private readonly threadStatus = new Map<string, EnvironmentThreadStatus>();
  private readonly threadErrors = new Map<string, string | null>();
  private readonly threadSubs: ThreadSubscriptionRecord[] = [];
  private readonly historyHandlers = new Map<
    string,
    (options?: LoadEarlierHistoryOptions) => Promise<ThreadHistoryLoadEarlierResult>
  >();

  readonly shellSubscribeCalls: EnvironmentId[] = [];
  readonly threadSubscribeCalls: ScopedThreadRef[] = [];
  readonly historyLoadCalls: Array<{
    readonly ref: ScopedThreadRef;
    readonly options?: LoadEarlierHistoryOptions;
  }> = [];

  readonly adapter: ReadOnlyThreadsRuntimeAdapter = {
    subscribeConnection: (listener): RuntimeSubscription => {
      this.connectionListeners.add(listener);
      listener(this.connection);
      return {
        dispose: () => {
          this.connectionListeners.delete(listener);
        },
      };
    },
    subscribeShell: (environmentId, listener): RuntimeSubscription => {
      this.shellSubscribeCalls.push(environmentId);
      const record: ShellSubscriptionRecord = { environmentId, listener, disposed: false };
      this.shellSubs.push(record);
      const current = this.shellStates.get(environmentId);
      if (current !== undefined) {
        listener(current);
      }
      return {
        dispose: () => {
          record.disposed = true;
        },
      };
    },
    subscribeThread: (ref, listener): RuntimeSubscription => {
      this.threadSubscribeCalls.push(ref);
      const record: ThreadSubscriptionRecord = { ref, listener, disposed: false };
      this.threadSubs.push(record);
      const snapshot = this.buildThreadSnapshot(ref);
      if (snapshot !== null) {
        listener(snapshot);
      }
      return {
        dispose: () => {
          record.disposed = true;
        },
      };
    },
    loadEarlierHistory: async (ref, options) => {
      this.historyLoadCalls.push({ ref, ...(options ? { options } : {}) });
      const handler = this.historyHandlers.get(this.key(ref));
      if (handler === undefined) return { _tag: "noop" };
      return handler(options);
    },
  };

  private key(ref: ScopedThreadRef): string {
    return `${ref.environmentId}:${ref.threadId}`;
  }

  activeShellSubscriptionCount(environmentId?: EnvironmentId): number {
    return this.shellSubs.filter(
      (sub) =>
        !sub.disposed && (environmentId === undefined || sub.environmentId === environmentId),
    ).length;
  }

  activeThreadSubscriptionCount(ref?: ScopedThreadRef): number {
    return this.threadSubs.filter(
      (sub) =>
        !sub.disposed &&
        (ref === undefined ||
          (sub.ref.environmentId === ref.environmentId && sub.ref.threadId === ref.threadId)),
    ).length;
  }

  setConnection(snapshot: RuntimeConnectionSnapshot): void {
    this.connection = snapshot;
    for (const listener of Array.from(this.connectionListeners)) {
      listener(snapshot);
    }
  }

  emitShell(snapshot: RuntimeShellSnapshot): void {
    this.shellStates.set(snapshot.environmentId, snapshot);
    for (const sub of Array.from(this.shellSubs)) {
      if (!sub.disposed && sub.environmentId === snapshot.environmentId) {
        sub.listener(snapshot);
      }
    }
  }

  pushThreadStreamItem(
    ref: ScopedThreadRef,
    item: OrchestrationV2ThreadStreamItem,
    status: EnvironmentThreadStatus = "live",
  ): void {
    const key = this.key(ref);
    const previous = this.threadStreams.get(key) ?? initialThreadStreamState;
    const next = applyThreadStreamItem(previous, item);
    this.threadStreams.set(key, next);
    this.threadStatus.set(key, status);
    this.threadErrors.set(key, null);
    this.emitThreadState(ref);
  }

  applyThreadHistory(
    ref: ScopedThreadRef,
    cursor: string,
    page: OrchestrationV2ThreadHistoryPage,
  ): void {
    const key = this.key(ref);
    const previous = this.threadStreams.get(key) ?? initialThreadStreamState;
    const next = applyThreadHistoryPage(previous, cursor, page);
    this.threadStreams.set(key, next);
    this.emitThreadState(ref);
  }

  setThreadStatus(
    ref: ScopedThreadRef,
    status: EnvironmentThreadStatus,
    error: string | null = null,
  ): void {
    const key = this.key(ref);
    this.threadStatus.set(key, status);
    this.threadErrors.set(key, error);
    this.emitThreadState(ref);
  }

  /** Simulates a misbehaving async transport delivering a late event on a disposed subscription. */
  forceDeliverLateThreadEvent(subscriptionIndex: number, snapshot: RuntimeThreadSnapshot): void {
    const sub = this.threadSubs[subscriptionIndex];
    if (sub === undefined) {
      throw new Error(`No thread subscription at index ${subscriptionIndex}`);
    }
    sub.listener(snapshot);
  }

  setHistoryHandler(
    ref: ScopedThreadRef,
    handler: (options?: LoadEarlierHistoryOptions) => Promise<ThreadHistoryLoadEarlierResult>,
  ): void {
    this.historyHandlers.set(this.key(ref), handler);
  }

  private buildThreadSnapshot(ref: ScopedThreadRef): RuntimeThreadSnapshot | null {
    const key = this.key(ref);
    const stream = this.threadStreams.get(key);
    const status = this.threadStatus.get(key);
    const error = this.threadErrors.get(key) ?? null;
    if (stream === undefined && status === undefined && error === null) {
      return null;
    }
    return {
      environmentId: ref.environmentId,
      threadId: ref.threadId,
      status: status ?? "empty",
      projection: stream?.projection ?? null,
      error,
      history: {
        ...EMPTY_THREAD_HISTORY_META,
        historyCursor: stream?.historyCursor ?? null,
        hasMoreHistory: stream?.historyCursor !== null && stream?.historyCursor !== undefined,
        latestLocalTurnOrdinal: stream?.partial?.latestLocalTurnOrdinal ?? null,
      },
      sequence: stream?.sequence ?? 0,
    };
  }

  private emitThreadState(ref: ScopedThreadRef): void {
    const snapshot = this.buildThreadSnapshot(ref);
    if (snapshot === null) return;
    for (const sub of Array.from(this.threadSubs)) {
      if (
        !sub.disposed &&
        sub.ref.environmentId === ref.environmentId &&
        sub.ref.threadId === ref.threadId
      ) {
        sub.listener(snapshot);
      }
    }
  }
}
