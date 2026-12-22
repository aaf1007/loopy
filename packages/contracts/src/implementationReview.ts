import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  NodeId,
  NonNegativeInt,
  PositiveInt,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ProviderOptionSelections } from "./model.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

export const IMPLEMENTATION_REVIEW_MAX_FINDINGS = 20;

/** The provider, model and address a user agreed to share a change with. */
export const ImplementationReviewer = Schema.Struct({
  instanceId: ProviderInstanceId,
  model: TrimmedNonEmptyString,
  options: Schema.optionalKey(ProviderOptionSelections),
  /**
   * An `implementationReviewDestination` id: a digest, because an address can hold a credential.
   * Without one, or once the instance sends elsewhere, nothing was approved and nothing is sent.
   */
  destination: Schema.optionalKey(TrimmedNonEmptyString),
});
export type ImplementationReviewer = typeof ImplementationReviewer.Type;

export const ImplementationReviewPriority = Schema.Literals(["critical", "high", "medium", "low"]);
export type ImplementationReviewPriority = typeof ImplementationReviewPriority.Type;

export const ImplementationReviewFinding = Schema.Struct({
  priority: ImplementationReviewPriority,
  path: TrimmedNonEmptyString,
  /** A line the reviewed diff shows, on its new side. Null when the finding is about the file. */
  line: Schema.NullOr(PositiveInt),
  title: TrimmedNonEmptyString,
  detail: Schema.String,
});
export type ImplementationReviewFinding = typeof ImplementationReviewFinding.Type;

/** Names exactly what a reviewer was sent. */
export const ImplementationReviewSnapshot = Schema.Struct({
  /** A digest of the patch, so any later edit gives another id. */
  id: TrimmedNonEmptyString,
  files: NonNegativeInt,
  additions: NonNegativeInt,
  deletions: NonNegativeInt,
  bytes: NonNegativeInt,
});
export type ImplementationReviewSnapshot = typeof ImplementationReviewSnapshot.Type;

/** Only `clean` and `findings` mean a reviewer read the change. */
export const ImplementationReviewStatus = Schema.Literals([
  "waiting",
  "running",
  "clean",
  "findings",
  "unavailable",
  "unsupported",
  "failed",
  "skipped",
  "canceled",
]);
export type ImplementationReviewStatus = typeof ImplementationReviewStatus.Type;

/** Why a change cannot be reviewed as it is. Nothing is shared for any of these. */
export const ImplementationReviewBlocker = Schema.Literals([
  "same_provider",
  "reviewer_unsupported",
  "reviewer_off",
  "reviewer_changed",
  "remote_task",
  "task_active",
  "shared_checkout",
  "checkout_missing",
  "baseline_missing",
  "no_changes",
  "too_large",
  "binary_files",
  "submodules",
  "multiple_repositories",
  "changes_outside_folder",
  "large_file_pointers",
  "snapshot_failed",
]);
export type ImplementationReviewBlocker = typeof ImplementationReviewBlocker.Type;

export const ImplementationReviewReason = Schema.Union([
  ImplementationReviewBlocker,
  Schema.Literals([
    "setting_changed",
    "task_not_completed",
    "thread_closed",
    "skipped_by_user",
    "reviewer_failed",
    "invalid_reply",
    "server_restarted",
  ]),
]);
export type ImplementationReviewReason = typeof ImplementationReviewReason.Type;

export const ImplementationReview = Schema.Struct({
  attemptId: TrimmedNonEmptyString,
  trigger: Schema.Literals(["automatic", "manual"]),
  reviewer: ImplementationReviewer,
  status: ImplementationReviewStatus,
  reason: Schema.optionalKey(ImplementationReviewReason),
  /** The provider's own words for a failure. */
  detail: Schema.optionalKey(Schema.String),
  snapshot: Schema.optionalKey(ImplementationReviewSnapshot),
  /** The change no longer matches `snapshot`. */
  stale: Schema.optionalKey(Schema.Boolean),
  findings: Schema.optionalKey(Schema.Array(ImplementationReviewFinding)),
  /** Lower-priority findings left out of `findings`. */
  omittedFindings: Schema.optionalKey(PositiveInt),
  // Strings, because a task's optional field must read the same in memory and as JSON.
  requestedAt: IsoDateTime,
  completedAt: Schema.NullOr(IsoDateTime),
});
export type ImplementationReview = typeof ImplementationReview.Type;

/** An open attempt may still share the change or be waiting to. */
export const isImplementationReviewOpen = (review: Pick<ImplementationReview, "status">) =>
  review.status === "waiting" || review.status === "running";

export const isImplementationReviewResult = (review: Pick<ImplementationReview, "status">) =>
  review.status === "clean" || review.status === "findings";

export const ImplementationReviewTaskInput = Schema.Struct({
  threadId: ThreadId,
  taskId: NodeId,
});
export type ImplementationReviewTaskInput = typeof ImplementationReviewTaskInput.Type;

export const ImplementationReviewStartInput = Schema.Struct({
  ...ImplementationReviewTaskInput.fields,
  reviewer: ImplementationReviewer,
  /** The snapshot the user was shown; the server refuses to send any other. */
  snapshotId: TrimmedNonEmptyString,
});
export type ImplementationReviewStartInput = typeof ImplementationReviewStartInput.Type;

export const ImplementationReviewPreviewFile = Schema.Struct({
  path: TrimmedNonEmptyString,
  additions: NonNegativeInt,
  deletions: NonNegativeInt,
});

/** What a review started now would share. Reading it sends nothing to a provider. */
export const ImplementationReviewPreview = Schema.Struct({
  blocker: Schema.NullOr(ImplementationReviewBlocker),
  snapshot: Schema.NullOr(ImplementationReviewSnapshot),
  files: Schema.Array(ImplementationReviewPreviewFile),
  /** Another thread works in the same folder, so the change may include its edits. */
  sharedCheckout: Schema.Boolean,
  /** The task text, which goes along with the patch. */
  taskBytes: NonNegativeInt,
});
export type ImplementationReviewPreview = typeof ImplementationReviewPreview.Type;

export class ImplementationReviewError extends Schema.TaggedError<ImplementationReviewError>()(
  "ImplementationReviewError",
  {
    reason: Schema.Union([
      ImplementationReviewBlocker,
      Schema.Literals(["task_not_found", "already_running", "snapshot_changed", "internal"]),
    ]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Implementation review refused: ${this.reason}.`;
  }
}
