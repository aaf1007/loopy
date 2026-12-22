import * as Schema from "effect/Schema";

import {
  GitRefName,
  IsoDateTime,
  NonNegativeInt,
  PositiveInt,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { IssueRef, IssueScopeRef, IssueState } from "./issue.ts";
import { ModelSelection } from "./modelSelection.ts";
import { RuntimeMode } from "./providerPolicy.ts";

export const ISSUE_QUEUE_MAX_ISSUES = 20;
export const ISSUE_QUEUE_MAX_RUNNING = 5;
export const ISSUE_QUEUE_INSTRUCTIONS_MAX_CHARS = 4_000;

/** The client names a queue, so a start repeated after a lost reply lands on the same one. */
export const IssueQueueId = TrimmedNonEmptyString.check(
  Schema.isPattern(/^[A-Za-z0-9-]{8,64}$/),
).pipe(Schema.brand("IssueQueueId"));
export type IssueQueueId = typeof IssueQueueId.Type;

/** `owner/repo#12`, lower case: a prerequisite can live in another repository. */
export const IssueQueueNodeId = TrimmedNonEmptyString.check(Schema.isMaxLength(300));
export type IssueQueueNodeId = typeof IssueQueueNodeId.Type;

const IssueQueueSelection = Schema.Struct({
  key: IssueRef.fields.key,
  /** Replaces what the tracker says this issue is blocked by. Absent keeps the tracker's. */
  waitsFor: Schema.optional(
    Schema.Array(IssueQueueNodeId).check(Schema.isMaxLength(ISSUE_QUEUE_MAX_ISSUES * 5)),
  ),
});

export const IssueQueuePreviewInput = Schema.Struct({
  ...IssueScopeRef.fields,
  issues: Schema.Array(IssueQueueSelection)
    .check(Schema.isMinLength(1))
    .check(Schema.isMaxLength(ISSUE_QUEUE_MAX_ISSUES)),
  /** Absent asks for the repository's default branch. */
  baseBranch: Schema.optional(GitRefName),
});
export type IssueQueuePreviewInput = typeof IssueQueuePreviewInput.Type;

/** Why an issue's changes do not count as present on the queue's base yet. */
export const IssueQueueWaitReason = Schema.Literals([
  /** Its own task has not started. */
  "not-started",
  "running",
  "failed",
  "cancelled",
  "issue-open",
  /** Closed, but not as completed, so there may be nothing to wait for. */
  "not-completed",
  "no-merged-change",
  "change-open",
  /** Merged, but its commit is not in the base. */
  "not-on-base",
  /** The tracker or Git could not answer; looked at again later. */
  "unverified",
]);
export type IssueQueueWaitReason = typeof IssueQueueWaitReason.Type;

export const IssueQueueWait = Schema.Struct({
  id: IssueQueueNodeId,
  reason: IssueQueueWaitReason,
  /** The change request the reason is about, where there is one. */
  change: Schema.optional(Schema.Struct({ number: PositiveInt, url: TrimmedNonEmptyString })),
});
export type IssueQueueWait = typeof IssueQueueWait.Type;

const IssueQueueIssue = Schema.Struct({
  id: IssueQueueNodeId,
  key: IssueRef.fields.key,
  /** `#12`, or `owner/repo#12` outside the queue's repository. */
  displayKey: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  url: TrimmedNonEmptyString,
});

export const IssueQueuePreviewNode = Schema.Struct({
  ...IssueQueueIssue.fields,
  state: IssueState,
  /** False for a prerequisite outside the selection, which the queue waits for and never starts. */
  queued: Schema.Boolean,
  waitsFor: Schema.Array(IssueQueueNodeId),
  /** For a prerequisite outside the selection: what it lacks now, or null when it is on the base. */
  waiting: Schema.NullOr(IssueQueueWait),
});
export type IssueQueuePreviewNode = typeof IssueQueuePreviewNode.Type;

/** Anything here stops the queue from being started until the selection changes. */
export const IssueQueueProblem = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("cycle"), ids: Schema.Array(IssueQueueNodeId) }),
  Schema.Struct({ kind: Schema.Literal("closed"), id: IssueQueueNodeId }),
  Schema.Struct({
    kind: Schema.Literal("unreadable"),
    id: IssueQueueNodeId,
    detail: TrimmedNonEmptyString,
  }),
  /** The tracker counts prerequisites this account cannot see. */
  Schema.Struct({
    kind: Schema.Literal("hidden-prerequisites"),
    id: IssueQueueNodeId,
    count: PositiveInt,
  }),
  Schema.Struct({ kind: Schema.Literal("already-queued"), id: IssueQueueNodeId }),
]);
export type IssueQueueProblem = typeof IssueQueueProblem.Type;

export const IssueQueuePreview = Schema.Struct({
  baseBranch: GitRefName,
  baseCommit: TrimmedNonEmptyString,
  nodes: Schema.Array(IssueQueuePreviewNode),
  problems: Schema.Array(IssueQueueProblem),
  /** What the user looked at. A start whose graph no longer matches it is refused. */
  fingerprint: TrimmedNonEmptyString,
});
export type IssueQueuePreview = typeof IssueQueuePreview.Type;

export const IssueQueueStartInput = Schema.Struct({
  ...IssueQueuePreviewInput.fields,
  queueId: IssueQueueId,
  baseBranch: GitRefName,
  fingerprint: TrimmedNonEmptyString,
  maxRunning: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: ISSUE_QUEUE_MAX_RUNNING })),
  modelSelection: ModelSelection,
  runtimeMode: RuntimeMode,
  instructions: Schema.String.check(Schema.isMaxLength(ISSUE_QUEUE_INSTRUCTIONS_MAX_CHARS)),
});
export type IssueQueueStartInput = typeof IssueQueueStartInput.Type;

export const IssueQueueTaskStatus = Schema.Literals([
  "waiting",
  "starting",
  "running",
  /** The agent's run ended. Its changes still have to reach the base to free what waits on it. */
  "finished",
  "failed",
  "cancelled",
]);
export type IssueQueueTaskStatus = typeof IssueQueueTaskStatus.Type;

export const IssueQueueTask = Schema.Struct({
  ...IssueQueueIssue.fields,
  waitsFor: Schema.Array(IssueQueueNodeId),
  status: IssueQueueTaskStatus,
  /** As of the queue's last look. Empty on a waiting task that only lacks a free slot. */
  waits: Schema.Array(IssueQueueWait),
  /** Counts starts; a retry is a new thread and worktree. */
  attempt: NonNegativeInt,
  threadId: Schema.NullOr(ThreadId),
  branch: Schema.NullOr(Schema.String),
  worktreePath: Schema.NullOr(Schema.String),
  /** The commit its worktree was created from. */
  baseCommit: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
});
export type IssueQueueTask = typeof IssueQueueTask.Type;

export const IssueQueueStatus = Schema.Literals(["active", "paused", "cancelled"]);
export type IssueQueueStatus = typeof IssueQueueStatus.Type;

export const IssueQueue = Schema.Struct({
  id: IssueQueueId,
  ...IssueScopeRef.fields,
  baseBranch: GitRefName,
  maxRunning: PositiveInt,
  modelSelection: ModelSelection,
  runtimeMode: RuntimeMode,
  status: IssueQueueStatus,
  /** Why the base could not be read at the last look. */
  error: Schema.NullOr(Schema.String),
  createdAt: IsoDateTime,
  tasks: Schema.Array(IssueQueueTask),
  /** Prerequisites outside the queue. */
  external: Schema.Array(IssueQueueIssue),
});
export type IssueQueue = typeof IssueQueue.Type;

export const IssueQueueList = Schema.Struct({ queues: Schema.Array(IssueQueue) });
export type IssueQueueList = typeof IssueQueueList.Type;

export const IssueQueueActionInput = Schema.Union([
  Schema.Struct({
    queueId: IssueQueueId,
    /** `dismiss` takes a queue with nothing left to do off the list. Its threads stay. */
    action: Schema.Literals(["pause", "resume", "cancel", "dismiss"]),
  }),
  Schema.Struct({
    queueId: IssueQueueId,
    action: Schema.Literals(["cancel-task", "retry-task"]),
    taskId: IssueQueueNodeId,
    /** The attempt the user saw, so a repeated request cannot act on a later one. */
    attempt: NonNegativeInt,
  }),
]);
export type IssueQueueActionInput = typeof IssueQueueActionInput.Type;

export class IssueQueueError extends Schema.TaggedError<IssueQueueError>()("IssueQueueError", {
  detail: TrimmedNonEmptyString,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}
