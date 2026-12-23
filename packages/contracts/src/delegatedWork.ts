import * as Schema from "effect/Schema";

import {
  EnvironmentId,
  ForwardCompatibleArray,
  ForwardCompatibleOptional,
  IsoDateTime,
  NodeId,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
} from "./baseSchemas.ts";
import { DelegatedTaskRole } from "./delegatedTask.ts";
import { ProviderDriverKind } from "./providerInstance.ts";
import { PullRequestChecksState, PullRequestState } from "./pullRequest.ts";

export const DelegatedTaskRating = Schema.Literals(["accepted", "reworked", "rejected"]);
export type DelegatedTaskRating = typeof DelegatedTaskRating.Type;

/** What a person said about a finished task. Never derived from its status, usage or text. */
export const DelegatedTaskFeedback = Schema.Struct({
  rating: DelegatedTaskRating,
  ratedAt: IsoDateTime,
});
export type DelegatedTaskFeedback = typeof DelegatedTaskFeedback.Type;

/** The newest tasks an answer holds; an answer that left some out says so. */
export const DELEGATED_WORK_MAX_TASKS = 500;

// A string on both sides: clients key their cached answers by the input's JSON.
const Instant = Schema.String.check(
  Schema.makeFilter((value) => Number.isFinite(Date.parse(value)) || "must be a date and time"),
);

/** Tasks requested at or after `since` and before `until`. */
export const DelegatedWorkInput = Schema.Struct({ since: Instant, until: Instant });
export type DelegatedWorkInput = typeof DelegatedWorkInput.Type;

/** A pull request linked to the task's own thread, as the server last read it. */
export const DelegatedWorkPullRequest = Schema.Struct({
  url: Schema.String,
  number: PositiveInt,
  state: PullRequestState,
  /** Absent when the host reported no checks, or none were read. */
  checksState: Schema.optionalKey(PullRequestChecksState),
  syncedAt: IsoDateTime,
});
export type DelegatedWorkPullRequest = typeof DelegatedWorkPullRequest.Type;

/**
 * One delegated request and the evidence recorded for it. A follow-up is a request of its own.
 * Carries no prompt, result or title: a client that may read the threads asks for those itself.
 */
export const DelegatedWorkTask = Schema.Struct({
  taskId: NodeId,
  parentThreadId: ThreadId,
  /** Null when the thread is gone, or belongs to a linked environment. */
  childThreadId: Schema.NullOr(ThreadId),
  remoteChild: Schema.optionalKey(
    Schema.Struct({ environmentId: EnvironmentId, threadId: ThreadId }),
  ),
  projectId: ProjectId,
  /** Absent on tasks from before roles were kept, and when the agent named none. */
  role: ForwardCompatibleOptional(DelegatedTaskRole),
  followUp: Schema.Boolean,
  driver: ProviderDriverKind,
  requestedModel: Schema.NullOr(Schema.String),
  /** Models the provider reported running, in order of first use. Empty when it reported none. */
  executedModels: Schema.Array(Schema.String),
  status: Schema.Literals(["unfinished", "completed", "failed", "cancelled", "interrupted"]),
  startedAt: IsoDateTime,
  completedAt: Schema.NullOr(IsoDateTime),
  /** The task's own agent, without tasks it delegated. Absent when nothing was reported. */
  usage: Schema.optionalKey(
    Schema.Struct({
      inputTokens: NonNegativeInt,
      outputTokens: NonNegativeInt,
      /** False when a turn reported nothing or only part, so the counts are a lower bound. */
      complete: Schema.Boolean,
    }),
  ),
  /** Only on the newest request of a thread: earlier ones share the thread's pull requests. */
  pullRequests: ForwardCompatibleArray(DelegatedWorkPullRequest),
  feedback: ForwardCompatibleOptional(DelegatedTaskFeedback),
});
export type DelegatedWorkTask = typeof DelegatedWorkTask.Type;

export const DelegatedWork = Schema.Struct({
  /** Newest first. */
  tasks: ForwardCompatibleArray(DelegatedWorkTask),
  truncated: Schema.Boolean,
});
export type DelegatedWork = typeof DelegatedWork.Type;

export class DelegatedWorkReadError extends Schema.TaggedError<DelegatedWorkReadError>()(
  "DelegatedWorkReadError",
  { cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return "Could not read delegated work.";
  }
}
