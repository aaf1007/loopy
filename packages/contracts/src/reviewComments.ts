import * as Schema from "effect/Schema";

import { ComposerContextId, ReviewCommentContextRecord } from "./composerContext.ts";
import { RunId, ThreadId } from "./baseSchemas.ts";

/** A diff comment that reached the agent with one of the thread's messages. */
export const SentReviewComment = Schema.Struct({
  record: ReviewCommentContextRecord,
  /** The run the comment's message went to. */
  runId: RunId,
  runFinished: Schema.Boolean,
  resolved: Schema.Boolean,
});
export type SentReviewComment = typeof SentReviewComment.Type;

export const SentReviewCommentsInput = Schema.Struct({ threadId: ThreadId });
export type SentReviewCommentsInput = typeof SentReviewCommentsInput.Type;

export const SetReviewCommentResolvedInput = Schema.Struct({
  threadId: ThreadId,
  contextId: ComposerContextId,
  resolved: Schema.Boolean,
});
export type SetReviewCommentResolvedInput = typeof SetReviewCommentResolvedInput.Type;

const SENT_REVIEW_COMMENT_FAILURE_MESSAGES = {
  not_found: "This comment is no longer part of the thread.",
  storage_failed: "Could not read or save the thread's review comments.",
} as const;

export class SentReviewCommentError extends Schema.TaggedError<SentReviewCommentError>()(
  "SentReviewCommentError",
  {
    reason: Schema.Literals(
      Object.keys(SENT_REVIEW_COMMENT_FAILURE_MESSAGES) as Array<
        keyof typeof SENT_REVIEW_COMMENT_FAILURE_MESSAGES
      >,
    ),
    cause: Schema.optionalKey(Schema.Defect()),
  },
) {
  override get message(): string {
    return SENT_REVIEW_COMMENT_FAILURE_MESSAGES[this.reason];
  }
}
