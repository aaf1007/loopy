import {
  CheckpointId,
  CheckpointRef,
  CheckpointScopeId,
  NodeId,
  type OrchestrationV2Checkpoint,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2ThreadProjection,
  ProviderSessionId,
  ProviderThreadId,
  RunAttemptId,
  RunId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { v2MessageRow, v2Now, v2Projection, v2ThreadId } from "./orchestrationV2TestFixtures.ts";
import { deriveThreadRewindTurnCounts } from "./threadRewind.ts";

const providerThreadId = ProviderThreadId.make("provider-thread");
const runId = (ordinal: number) => RunId.make(`run-${ordinal}`);

function userRow(
  ordinal: number,
  patch: Partial<Extract<OrchestrationV2ProjectedTurnItem["item"], { type: "user_message" }>> = {},
): OrchestrationV2ProjectedTurnItem {
  const row = v2MessageRow(`user-${ordinal}`, ordinal);
  return { ...row, item: { ...row.item, runId: runId(ordinal), ...patch } } as typeof row;
}

/** A run a background task started: it has a checkpoint but no user message. */
function notificationRow(ordinal: number): OrchestrationV2ProjectedTurnItem {
  const row = v2MessageRow(`notification-${ordinal}`, ordinal);
  return {
    ...row,
    item: { ...row.item, type: "notification", runId: runId(ordinal), summary: "Build finished" },
  } as unknown as typeof row;
}

function checkpoint(ordinal: number): OrchestrationV2Checkpoint {
  return {
    id: CheckpointId.make(`checkpoint-${ordinal}`),
    scopeId: CheckpointScopeId.make("root"),
    threadId: v2ThreadId,
    runId: ordinal === 0 ? null : runId(ordinal),
    nodeId: NodeId.make(`node-${ordinal}`),
    parentCheckpointId: null,
    ordinalWithinScope: ordinal,
    appRunOrdinal: ordinal === 0 ? null : ordinal,
    ref: CheckpointRef.make(`ref-${ordinal}`),
    status: "ready",
    files: [],
    capturedAt: v2Now,
  };
}

function projection(
  runCount: number,
  visibleTurnItems: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
): OrchestrationV2ThreadProjection {
  const ordinals = Array.from({ length: runCount }, (_, index) => index + 1);
  return {
    ...v2Projection,
    thread: { ...v2Projection.thread, activeProviderThreadId: providerThreadId },
    providerThreads: [
      {
        id: providerThreadId,
        providerInstanceId: v2Projection.thread.modelSelection.instanceId,
        providerSessionId: ProviderSessionId.make("session"),
      },
    ],
    runs: ordinals.map((ordinal) => ({
      id: runId(ordinal),
      ordinal,
      activeAttemptId: RunAttemptId.make(`attempt-${ordinal}`),
    })),
    providerTurns: ordinals.map((ordinal) => ({
      id: `turn-${ordinal}`,
      runAttemptId: `attempt-${ordinal}`,
      ordinal: 1,
      providerThreadId,
    })),
    checkpoints: [0, ...ordinals].map(checkpoint),
    visibleTurnItems,
  } as unknown as OrchestrationV2ThreadProjection;
}

describe("deriveThreadRewindTurnCounts", () => {
  const derive = (
    thread: OrchestrationV2ThreadProjection,
    options: { hasMoreHistory?: boolean; unsettledRunId?: RunId } = {},
  ) =>
    Object.fromEntries(
      deriveThreadRewindTurnCounts({
        projection: thread,
        hasMoreHistory: options.hasMoreHistory ?? false,
        unsettledRunId: options.unsettledRunId ?? null,
      }),
    );

  it("goes back to the run right before the message, even one only a notification shows", () => {
    expect(derive(projection(3, [userRow(1), notificationRow(2), userRow(3)]))).toEqual({
      "user-1": 0,
      "user-3": 2,
    });
  });

  it("offers no thread start while earlier history is not loaded", () => {
    expect(derive(projection(3, [userRow(2), userRow(3)]), { hasMoreHistory: true })).toEqual({
      "user-3": 2,
    });
  });

  it("leaves out inherited, steered, queued and still running messages", () => {
    const thread = projection(4, [
      { ...userRow(1), visibility: "inherited" },
      userRow(2),
      { ...userRow(2, { inputIntent: "steer" }), sourceItemId: v2MessageRow("steer", 9).item.id },
      userRow(3),
      userRow(4, { inputIntent: "queued_turn", status: "pending" }),
    ]);
    expect(derive(thread, { unsettledRunId: runId(3) })).toEqual({ "user-2": 0 });
  });

  it("offers nothing when the conversation has no provider session to rewind", () => {
    const thread = projection(2, [userRow(1), userRow(2)]);
    expect(derive({ ...thread, providerThreads: [] })).toEqual({});
  });
});
