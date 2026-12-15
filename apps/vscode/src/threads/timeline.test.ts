import {
  CheckpointId,
  CheckpointScopeId,
  CheckpointRef,
  NodeId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import {
  EMPTY_THREAD_HISTORY_META,
  mergeOlderHistoryIntoProjection,
} from "@t3tools/client-runtime/state/thread-history-merge";
import { describe, expect, it } from "vite-plus/test";

import { createFollowScrollState, reduceFollowScroll } from "./followScroll.ts";
import {
  applyTimelineUpdatePatch,
  createReadOnlyTimelineProjector,
  diffTimelineSnapshots,
} from "./timeline.ts";
import {
  FIXTURE_ENV_LOCAL,
  makeApprovalRequestItem,
  makeAssistantMessageItem,
  makeCommandItem,
  makeProjectedRow,
  makeRun,
  makeRuntimeRequest,
  makeThreadProjection,
  makeTurnItemBase,
  makeUserInputRequestItem,
  makeUserMessageItem,
} from "./testFixtures.ts";

describe("createReadOnlyTimelineProjector and incremental patches", () => {
  const threadId = ThreadId.make("thread-live");
  const runId = RunId.make("run-1");

  it("keeps the full file count but only offers the matching checkpoint’s listed paths", () => {
    const base = makeTurnItemBase({ id: "changes", threadId, runId, ordinal: 1 });
    const id = CheckpointId.make("checkpoint");
    const scopeId = CheckpointScopeId.make("scope");
    const files = [{ path: "a.ts", kind: "modified", additions: 4, deletions: 1 }];
    const projection = makeThreadProjection({
      threadId,
      projectId: "proj-1",
      items: [
        {
          ...base,
          type: "checkpoint",
          checkpointId: id,
          scopeId,
          files: [],
          filesOmitted: true,
        },
      ],
    });
    const checkpoint = {
      id,
      scopeId,
      threadId,
      runId,
      nodeId: NodeId.make("node"),
      ordinalWithinScope: 2,
      parentCheckpointId: null,
      appRunOrdinal: 1,
      ref: CheckpointRef.make("refs/t3/orchestration-v2/checkpoints/test/ordinal/2"),
      status: "ready" as const,
      files,
      filesTotal: { count: 5, additions: 9, deletions: 2 },
      capturedAt: base.updatedAt,
    };
    const project = (scope: typeof scopeId) =>
      createReadOnlyTimelineProjector().project({
        environmentId: FIXTURE_ENV_LOCAL,
        projection: { ...projection, checkpoints: [{ ...checkpoint, scopeId: scope }] },
        sequence: 1,
        history: EMPTY_THREAD_HISTORY_META,
        environmentLabel: "Local",
      }).items[0];
    expect(project(scopeId)).toMatchObject({
      checkpoint: { files, count: 5, ordinal: 2 },
      detail: expect.stringContaining("1 of 5"),
    });
    expect(project(CheckpointScopeId.make("other"))).not.toHaveProperty("checkpoint");
  });

  it("projects messages, streamed text, tool summaries, pending approvals, and resolved questions read-only", () => {
    const projector = createReadOnlyTimelineProjector();
    const projection = makeThreadProjection({
      threadId: "thread-live",
      projectId: "proj-1",
      title: "Live Turn",
      runs: [makeRun({ id: "run-1", threadId, status: "running" })],
      runtimeRequests: [
        makeRuntimeRequest({
          id: "req-approve",
          kind: "command",
          status: "pending",
        }),
        makeRuntimeRequest({
          id: "req-q",
          kind: "user_input",
          status: "resolved",
          answers: { "q-1": "Yes" },
        }),
      ],
      items: [
        makeUserMessageItem({ id: "u-1", threadId, ordinal: 1, text: "Run the tests", runId }),
        makeCommandItem({
          id: "cmd-1",
          threadId,
          ordinal: 2,
          command: "vp test run apps/vscode/src/threads",
          status: "completed",
          exitCode: 0,
          output: "3 passed",
          runId,
        }),
        makeApprovalRequestItem({
          id: "appr-1",
          requestId: "req-approve",
          threadId,
          ordinal: 3,
          prompt: "Allow running git status?",
          reason: "Inspect workspace",
          runId,
        }),
        makeUserInputRequestItem({
          id: "ask-1",
          requestId: "req-q",
          threadId,
          ordinal: 4,
          question: "Continue with fix?",
          status: "completed",
          runId,
        }),
        makeAssistantMessageItem({
          id: "a-1",
          threadId,
          ordinal: 5,
          text: "Running checks",
          streaming: true,
          runId,
        }),
      ],
    });

    const snapshot = projector.project({
      environmentId: FIXTURE_ENV_LOCAL,
      projection,
      sequence: 5,
      history: EMPTY_THREAD_HISTORY_META,
      environmentLabel: "MacBook Pro",
    });

    expect(snapshot.isWorking).toBe(true);
    expect(snapshot.items.map((item) => item.kind)).toEqual([
      "user-message",
      "tool-summary",
      "request",
      "request",
      "assistant-message",
    ]);

    const toolItem = snapshot.items[1];
    expect(toolItem?.kind).toBe("tool-summary");
    if (toolItem?.kind === "tool-summary") {
      expect(toolItem.detail).toBe("Exit code 0");
      expect(toolItem.outputPreview).toBe("3 passed");
    }

    const approvalInline = snapshot.items[2];
    expect(approvalInline?.kind).toBe("request");
    if (approvalInline?.kind === "request") {
      expect(approvalInline.status).toBe("pending");
      expect(approvalInline.respondHint).toContain("Loopy (MacBook Pro)");
    }

    const resolvedQuestion = snapshot.items[3];
    expect(resolvedQuestion?.kind).toBe("request");
    if (resolvedQuestion?.kind === "request") {
      expect(resolvedQuestion.status).toBe("resolved");
      expect(resolvedQuestion.answers).toEqual({ "q-1": "Yes" });
      expect(resolvedQuestion.respondHint).toBeNull();
    }

    expect(snapshot.pendingRequests).toHaveLength(1);
    expect(snapshot.pendingRequests[0]).toMatchObject({
      kind: "approval",
      requestId: "req-approve",
      responseCapability: "live",
    });
    expect(snapshot.pendingRequests[0]?.respondHint).toContain("Approve or decline in Loopy");
  });

  it("emits minimal streaming text deltas, appends, and prepends that round-trip losslessly", () => {
    const projector = createReadOnlyTimelineProjector();
    const initialProjection = makeThreadProjection({
      threadId: "thread-live",
      projectId: "proj-1",
      items: [
        makeUserMessageItem({ id: "u-2", threadId, ordinal: 10, text: "Hello", runId }),
        makeAssistantMessageItem({
          id: "a-2",
          threadId,
          ordinal: 11,
          text: "Hi ",
          streaming: true,
          runId,
        }),
      ],
    });

    const snap1 = projector.project({
      environmentId: FIXTURE_ENV_LOCAL,
      projection: initialProjection,
      sequence: 10,
      history: {
        ...EMPTY_THREAD_HISTORY_META,
        hasMoreHistory: true,
        historyCursor: "cursor-1",
      },
    });
    const resetPatch = diffTimelineSnapshots(null, snap1);
    expect(resetPatch.kind).toBe("reset");
    let viewState = applyTimelineUpdatePatch(null, resetPatch);
    expect(viewState).toEqual(snap1);

    // Unchanged snapshot produces noop
    expect(diffTimelineSnapshots(snap1, snap1)).toEqual({ kind: "noop" });

    // Streaming token growth produces a single textDelta without resending prior items
    const streamedProjection = makeThreadProjection({
      threadId: "thread-live",
      projectId: "proj-1",
      items: [
        makeUserMessageItem({ id: "u-2", threadId, ordinal: 10, text: "Hello", runId }),
        makeAssistantMessageItem({
          id: "a-2",
          threadId,
          ordinal: 11,
          text: "Hi there!",
          streaming: false,
          runId,
          updatedAt: "2026-06-20T00:02:10.000Z",
        }),
      ],
      updatedAt: "2026-06-20T00:02:10.000Z",
    });
    const snap2 = projector.project({
      environmentId: FIXTURE_ENV_LOCAL,
      projection: streamedProjection,
      sequence: 11,
      history: {
        ...EMPTY_THREAD_HISTORY_META,
        hasMoreHistory: true,
        historyCursor: "cursor-1",
      },
    });
    const streamPatch = diffTimelineSnapshots(snap1, snap2);
    expect(streamPatch.kind).toBe("patch");
    if (streamPatch.kind === "patch") {
      expect(streamPatch.prependedItems).toHaveLength(0);
      expect(streamPatch.appendedItems).toHaveLength(0);
      expect(streamPatch.updatedItems).toHaveLength(0);
      expect(streamPatch.textDeltas).toEqual([
        {
          id: `${threadId}:a-2`,
          kind: "assistant-message",
          textDelta: "there!",
          streaming: false,
          updatedAt: "2026-06-20T00:02:10.000Z",
          position: 1,
        },
      ]);
    }
    viewState = applyTimelineUpdatePatch(viewState, streamPatch);
    expect(viewState).toEqual(snap2);

    // Prepending older history via Loopy's mergeOlderHistoryIntoProjection produces prependedItems
    const olderRow = makeProjectedRow(
      makeUserMessageItem({ id: "u-1", threadId, ordinal: 1, text: "Earlier prompt" }),
      0,
    );
    const mergedProjection = mergeOlderHistoryIntoProjection(streamedProjection, [olderRow]);
    const snap3 = projector.project({
      environmentId: FIXTURE_ENV_LOCAL,
      projection: mergedProjection,
      sequence: 11,
      history: {
        ...EMPTY_THREAD_HISTORY_META,
        hasMoreHistory: false,
        historyCursor: null,
        expanded: true,
      },
    });
    const prependPatch = diffTimelineSnapshots(snap2, snap3);
    expect(prependPatch.kind).toBe("patch");
    if (prependPatch.kind === "patch") {
      expect(prependPatch.prependedItems.map((item) => item.id)).toEqual([`${threadId}:u-1`]);
      expect(prependPatch.updatedItems).toHaveLength(0);
      expect(prependPatch.appendedItems).toHaveLength(0);
    }
    viewState = applyTimelineUpdatePatch(viewState, prependPatch);
    expect(viewState).toEqual(snap3);
  });
});

describe("reduceFollowScroll", () => {
  const threadKey = "env-local:thread-live";
  const threadId = ThreadId.make("thread-live");

  it("follows new output at bottom, preserves position while reading history, and offers jump to latest", () => {
    let state = createFollowScrollState(threadKey);

    const streamDeltaPatch = {
      kind: "patch" as const,
      environmentId: FIXTURE_ENV_LOCAL,
      threadId,
      prependedItems: [],
      appendedItems: [],
      updatedItems: [],
      textDeltas: [
        {
          id: `${threadId}:a-1`,
          kind: "assistant-message" as const,
          textDelta: " more",
          streaming: true,
          updatedAt: "2026-06-20T00:02:01.000Z",
          position: 1,
        },
      ],
      removedItemIds: [],
      metadata: {},
    };

    // Following at bottom -> auto-scrolls to bottom
    const atBottomUpdate = reduceFollowScroll(state, {
      type: "timeline-update",
      threadKey,
      patch: streamDeltaPatch,
    });
    state = atBottomUpdate.state;
    expect(atBottomUpdate.effect.scrollToBottom).toBe(true);
    expect(state.showJumpToLatest).toBe(false);

    // User scrolls up to read earlier messages
    const scrolledUp = reduceFollowScroll(state, {
      type: "user-scroll",
      isAtBottom: false,
      anchorItemId: `${threadId}:u-1`,
    });
    state = scrolledUp.state;
    expect(state.mode).toBe("reading-history");
    expect(state.anchorItemId).toBe(`${threadId}:u-1`);

    // Streaming output arrives while reading history -> does NOT jump to bottom
    const detachedUpdate = reduceFollowScroll(state, {
      type: "timeline-update",
      threadKey,
      patch: streamDeltaPatch,
    });
    state = detachedUpdate.state;
    expect(detachedUpdate.effect.scrollToBottom).toBe(false);
    expect(state.hasNewOutput).toBe(true);
    expect(state.showJumpToLatest).toBe(true);

    // Prepending older history preserves anchor and never jumps to bottom
    const prependUpdate = reduceFollowScroll(state, {
      type: "timeline-update",
      threadKey,
      patch: {
        kind: "patch",
        environmentId: FIXTURE_ENV_LOCAL,
        threadId,
        prependedItems: [
          {
            id: `${threadId}:u-0`,
            sourceThreadId: threadId,
            itemId: "u-0" as never,
            position: 0,
            ordinal: 0,
            createdAt: "2026-06-20T00:00:00.000Z",
            updatedAt: "2026-06-20T00:00:00.000Z",
            kind: "user-message",
            messageId: "msg-u-0" as never,
            text: "Older message",
            inputIntent: "turn_start",
            attachments: [],
          },
        ],
        appendedItems: [],
        updatedItems: [],
        textDeltas: [],
        removedItemIds: [],
        metadata: {},
      },
    });
    state = prependUpdate.state;
    expect(prependUpdate.effect).toEqual({ scrollToBottom: false, preserveAnchor: true });

    // Jumping to latest re-engages live following
    const jumped = reduceFollowScroll(state, { type: "jump-to-latest" });
    expect(jumped.effect.scrollToBottom).toBe(true);
    expect(jumped.state.mode).toBe("following");
    expect(jumped.state.showJumpToLatest).toBe(false);
    expect(jumped.state.unreadItemCount).toBe(0);
  });
});
