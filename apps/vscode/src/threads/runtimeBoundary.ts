import type {
  EnvironmentId,
  OrchestrationV2ShellSnapshot,
  OrchestrationV2ThreadProjection,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import type {
  EnvironmentShellState,
  EnvironmentShellStatus,
} from "@t3tools/client-runtime/state/shell";
import type { ThreadHistoryMeta } from "@t3tools/client-runtime/state/thread-history-merge";
import type {
  EnvironmentThreadState,
  EnvironmentThreadStatus,
  ThreadHistoryLoadEarlierResult,
} from "@t3tools/client-runtime/state/threads";
import * as Option from "effect/Option";

export interface RuntimeSubscription {
  dispose(): void;
}

export type RuntimeConnectionPhase = EnvironmentConnectionPhase | "disconnected";

export interface RuntimeConnectionSnapshot {
  readonly environmentId: EnvironmentId | null;
  readonly environmentLabel?: string | null;
  readonly phase: RuntimeConnectionPhase;
  readonly error: string | null;
}

export interface RuntimeShellSnapshot {
  readonly environmentId: EnvironmentId;
  readonly status: EnvironmentShellStatus;
  readonly snapshot: OrchestrationV2ShellSnapshot | null;
  readonly error: string | null;
  readonly generation: number;
  readonly removedAt: ReadonlyMap<ThreadId, number>;
}

export interface RuntimeThreadSnapshot {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly status: EnvironmentThreadStatus;
  readonly projection: OrchestrationV2ThreadProjection | null;
  readonly error: string | null;
  readonly history: ThreadHistoryMeta;
  readonly sequence: number;
}

export interface LoadEarlierHistoryOptions {
  readonly throughEntryId?: string;
  readonly workAnchorId?: string;
}

/**
 * Strictly read-only input boundary over Loopy's shared `client-runtime`.
 * Deliberately exposes no mutation commands, RPC clients, or separate history storage.
 */
export interface ReadOnlyThreadsRuntimeAdapter {
  readonly subscribeConnection: (
    listener: (snapshot: RuntimeConnectionSnapshot) => void,
  ) => RuntimeSubscription;
  readonly subscribeShell: (
    environmentId: EnvironmentId,
    listener: (snapshot: RuntimeShellSnapshot) => void,
  ) => RuntimeSubscription;
  readonly subscribeThread: (
    ref: ScopedThreadRef,
    listener: (snapshot: RuntimeThreadSnapshot) => void,
  ) => RuntimeSubscription;
  readonly loadEarlierHistory: (
    ref: ScopedThreadRef,
    options?: LoadEarlierHistoryOptions,
  ) => Promise<ThreadHistoryLoadEarlierResult>;
}

export function fromEnvironmentShellState(
  environmentId: EnvironmentId,
  state: EnvironmentShellState,
): RuntimeShellSnapshot {
  return {
    environmentId,
    status: state.status,
    snapshot: Option.getOrNull(state.snapshot),
    error: Option.getOrNull(state.error),
    generation: state.generation,
    removedAt: state.removedAt,
  };
}

export function fromEnvironmentThreadState(
  ref: ScopedThreadRef,
  state: EnvironmentThreadState,
): RuntimeThreadSnapshot {
  return {
    environmentId: ref.environmentId,
    threadId: ref.threadId,
    status: state.status,
    projection: Option.getOrNull(state.data),
    error: Option.getOrNull(state.error),
    history: state.history,
    sequence: state.sequence,
  };
}
