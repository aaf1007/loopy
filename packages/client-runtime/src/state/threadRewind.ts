// @effect-diagnostics globalTimers:off - Clients await the rewind outside an Effect runtime.
import type {
  CommandId,
  MessageId,
  OrchestrationV2Checkpoint,
  OrchestrationV2ProviderTurn,
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
  RunAttemptId,
  RunId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { Atom, AtomRegistry } from "effect/reactivity";
import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";

import type { ThreadStructure } from "./models.ts";
import {
  deriveThreadCheckpointSummaries,
  type ThreadCheckpointSummary,
} from "./threadCheckpoints.ts";
import { repositoryCheckpointScopeIds } from "./threadRepositories.ts";
import type { EnvironmentThreadState } from "./threadState.ts";

/** A timeline row that proves its run is part of the visible conversation. */
export interface RewindTimelineRow {
  readonly runId: RunId | null | undefined;
  /** Inherited history belongs to the source thread, not our checkpoint scope. */
  readonly inherited: boolean;
  readonly userMessage: {
    readonly id: MessageId;
    readonly inputIntent?:
      | Extract<OrchestrationV2TurnItem, { readonly type: "user_message" }>["inputIntent"]
      | undefined;
  } | null;
}

// Run ordinals keep increasing after a rewind; only visible local runs define predecessors.
export function deriveRewindTurnCounts(input: {
  readonly rows: ReadonlyArray<RewindTimelineRow>;
  readonly checkpoints: ReadonlyArray<ThreadCheckpointSummary>;
  readonly threadStartCheckpointAvailable: boolean;
  readonly availableRevertTurnCounts?: ReadonlySet<number> | undefined;
  readonly unsettledRunId?: RunId | null | undefined;
}): Map<MessageId, number> {
  const turnCountByRunId = new Map<RunId, number>();
  for (const checkpoint of input.checkpoints) {
    if (isRewindableCheckpoint(checkpoint)) {
      turnCountByRunId.set(checkpoint.runId, checkpoint.checkpointTurnCount);
    }
  }
  const targetByRunId = new Map<RunId, number | undefined>();
  const byUserMessageId = new Map<MessageId, number>();
  let previousRunId: RunId | null = null;
  for (const { runId, inherited, userMessage } of input.rows) {
    if (inherited || runId == null) continue;
    if (!targetByRunId.has(runId)) {
      targetByRunId.set(
        runId,
        previousRunId === null
          ? input.threadStartCheckpointAvailable
            ? 0
            : undefined
          : turnCountByRunId.get(previousRunId),
      );
      previousRunId = runId;
    }
    if (userMessage === null || runId === input.unsettledRunId) continue;
    if (userMessage.inputIntent !== "turn_start" && userMessage.inputIntent !== "queued_turn") {
      continue;
    }
    const target = targetByRunId.get(runId);
    if (
      target !== undefined &&
      (input.availableRevertTurnCounts === undefined || input.availableRevertTurnCounts.has(target))
    )
      byUserMessageId.set(userMessage.id, target);
  }
  return byUserMessageId;
}

/** The user messages of a loaded thread it can be rewound to, with each one's revert turn count. */
export function deriveThreadRewindTurnCounts(input: {
  readonly projection: ThreadStructure;
  readonly hasMoreHistory: boolean;
  readonly unsettledRunId: RunId | null;
}): Map<MessageId, number> {
  const { projection } = input;
  const availableRevertTurnCounts = deriveAvailableRevertTurnCounts(projection);
  if (availableRevertTurnCounts.size === 0) return new Map();
  return deriveRewindTurnCounts({
    rows: projection.visibleTurnItems.flatMap(({ item, visibility }): RewindTimelineRow[] => {
      const row = { runId: item.runId, inherited: visibility === "inherited" };
      if (item.type === "user_message") {
        // The queue shows this one until its run starts.
        if (item.inputIntent === "queued_turn" && item.status === "pending") return [];
        return [{ ...row, userMessage: { id: item.messageId, inputIntent: item.inputIntent } }];
      }
      return item.type === "assistant_message" || item.type === "notification"
        ? [{ ...row, userMessage: null }]
        : [];
    }),
    checkpoints: deriveThreadCheckpointSummaries(projection),
    threadStartCheckpointAvailable:
      !input.hasMoreHistory && findRevertCheckpoint(projection, 0) !== undefined,
    availableRevertTurnCounts,
    unsettledRunId: input.unsettledRunId,
  });
}

// A missing or failed snapshot (no git, a side chat, a capture error) still pins a
// conversation position; only restoring files needs a ready one.
function isRewindableCheckpoint(checkpoint: Pick<OrchestrationV2Checkpoint, "status">) {
  return checkpoint.status !== "stale";
}

export function findRevertCheckpoint(
  projection:
    | Pick<OrchestrationV2ThreadProjection, "checkpoints" | "checkpointScopes">
    | null
    | undefined,
  turnCount: number,
): OrchestrationV2Checkpoint | undefined {
  if (projection == null) return undefined;
  // A tracked repository's baseline also sits at ordinal zero; it is never a rewind target.
  const repositoryScopeIds = repositoryCheckpointScopeIds(projection.checkpointScopes);
  return projection.checkpoints.findLast(
    (checkpoint) =>
      !repositoryScopeIds.has(checkpoint.scopeId) &&
      isRewindableCheckpoint(checkpoint) &&
      (turnCount === 0
        ? checkpoint.ordinalWithinScope === 0 && checkpoint.appRunOrdinal === null
        : checkpoint.appRunOrdinal === turnCount),
  );
}

/**
 * Run ordinals the conversation can be reverted to: those whose provider turn belongs to the
 * active provider thread, plus 0 for the thread start. Empty without a live provider session
 * on the thread's selected instance.
 */
export function deriveAvailableRevertTurnCounts(projection: ThreadStructure | null) {
  const available = new Set<number>();
  const providerThread = projection?.providerThreads.find(
    (candidate) => candidate.id === projection.thread.activeProviderThreadId,
  );
  if (
    !providerThread?.providerSessionId ||
    providerThread.providerInstanceId !== projection?.thread.modelSelection.instanceId
  )
    return available;
  available.add(0);
  const attemptsById = new Map(projection.attempts.map((attempt) => [attempt.id, attempt]));
  const providerTurnsById = new Map<
    OrchestrationV2ProviderTurn["id"],
    OrchestrationV2ProviderTurn
  >();
  const latestTurnByAttempt = new Map<RunAttemptId, OrchestrationV2ProviderTurn>();
  for (const turn of projection.providerTurns) {
    providerTurnsById.set(turn.id, turn);
    if (turn.runAttemptId === null) continue;
    const latest = latestTurnByAttempt.get(turn.runAttemptId);
    if (latest === undefined || turn.ordinal > latest.ordinal) {
      latestTurnByAttempt.set(turn.runAttemptId, turn);
    }
  }
  for (const run of projection.runs) {
    if (run.activeAttemptId === null) continue;
    const attempt = attemptsById.get(run.activeAttemptId);
    const providerTurn =
      latestTurnByAttempt.get(run.activeAttemptId) ??
      (attempt?.providerTurnId == null ? undefined : providerTurnsById.get(attempt.providerTurnId));
    // A ready file checkpoint alone cannot restore the provider conversation.
    if (providerTurn?.providerThreadId === providerThread.id) available.add(run.ordinal);
  }
  return available;
}

/** The server never refused the rewind, so it may still have happened. */
export class ThreadRewindTimeoutError extends Schema.TaggedError<ThreadRewindTimeoutError>()(
  "ThreadRewindTimeoutError",
  { message: Schema.String },
) {}
export const isThreadRewindTimeoutError = Schema.is(ThreadRewindTimeoutError);

/**
 * Runs `revert` and resolves once the projection shows the thread at `turnCount`, with the
 * repositories the server could not restore. Rejects with the projected failure.
 */
export async function waitForThreadRewind(
  input: {
    readonly registry: AtomRegistry.AtomRegistry;
    readonly threadAtom: Atom.Atom<Pick<EnvironmentThreadState, "data">>;
    readonly turnCount: number;
    readonly requestId: CommandId;
    readonly revert: () => Promise<void>;
    readonly timeoutMs?: number | undefined;
  },
  resolveMessage: MFunctionType = mFallback,
): Promise<ReadonlyArray<string>> {
  const { registry, threadAtom, turnCount, requestId, revert, timeoutMs = 120_000 } = input;
  const readProjection = () => Option.getOrNull(registry.get(threadAtom).data);
  const initial = readProjection();
  const providerThreadId = initial?.thread.activeProviderThreadId;
  const initialProviderThread = initial?.providerThreads.find(
    (providerThread) => providerThread.id === providerThreadId,
  );
  const initialProviderThreadIds = new Set(initial?.providerThreads.map((thread) => thread.id));
  // Paging can omit the source run. Rollback commits the entire settled suffix atomically.
  const witness = initial?.runs.reduce<(typeof initial.runs)[number] | undefined>((latest, run) => {
    if (
      run.ordinal <= turnCount ||
      (run.status !== "completed" &&
        run.status !== "interrupted" &&
        run.status !== "failed" &&
        run.status !== "cancelled")
    )
      return latest;
    return latest === undefined || run.ordinal > latest.ordinal ? run : latest;
  }, undefined);
  if (witness === undefined) {
    throw new Error(
      resolveMessage(msg("The thread has changed. Select a message to rewind again.")),
    );
  }
  return new Promise<ReadonlyArray<string>>((resolve, reject) => {
    let settled = false;
    let accepted = false;
    let unsubscribe = () => {};
    let timeout: ReturnType<typeof globalThis.setTimeout> | undefined;
    const finish = (error?: unknown) => {
      if (settled) return;
      settled = true;
      if (timeout !== undefined) globalThis.clearTimeout(timeout);
      unsubscribe();
      if (error !== undefined) return reject(error);
      const unrestored = readProjection()?.thread.rollbackUnrestored;
      resolve(unrestored?.requestId === requestId ? unrestored.repositories : []);
    };
    const inspect = () => {
      const thread = readProjection();
      if (!thread) return;
      const failure = thread.thread.rollbackFailure;
      if (failure?.requestId === requestId) {
        finish(new Error(failure.message));
        return;
      }
      if (
        accepted &&
        thread.providerThreads.some(
          (providerThread) =>
            (providerThread.id === providerThreadId ||
              // Claude resets to a fresh root session when rewinding to thread start.
              (turnCount === 0 &&
                providerThread.ownerNodeId === null &&
                providerThread.appThreadId === initial?.thread.id &&
                providerThread.providerInstanceId === initialProviderThread?.providerInstanceId &&
                !initialProviderThreadIds.has(providerThread.id))) &&
            providerThread.lastRunOrdinal === (turnCount === 0 ? null : turnCount),
        ) &&
        thread.runs.some((run) => run.id === witness.id && run.status === "rolled_back")
      )
        finish();
    };
    unsubscribe = registry.subscribe(threadAtom, inspect);
    timeout = globalThis.setTimeout(() => {
      finish(
        new ThreadRewindTimeoutError({
          message: resolveMessage(msg("Timed out waiting for the thread to rewind.")),
        }),
      );
    }, timeoutMs);
    Promise.resolve()
      .then(revert)
      .then(() => {
        accepted = true;
        inspect();
      }, finish);
  });
}
