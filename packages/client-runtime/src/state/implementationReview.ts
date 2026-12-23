import {
  type ImplementationReview,
  ImplementationReviewError,
  type ImplementationReviewPriority,
  type ImplementationReviewReason,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { mFallback, msg } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";

export const IMPLEMENTATION_REVIEW_PRIORITY_LABELS: Record<ImplementationReviewPriority, string> = {
  critical: msg("Critical", { $context: "code review finding priority" }),
  high: msg("High", { $context: "code review finding priority" }),
  medium: msg("Medium", { $context: "code review finding priority" }),
  low: msg("Low", { $context: "code review finding priority" }),
};

const STATUS_LABELS: Record<Exclude<ImplementationReview["status"], "findings">, string> = {
  waiting: msg("Review waiting"),
  running: msg("Reviewing"),
  clean: msg("No review findings"),
  unavailable: msg("Review unavailable"),
  unsupported: msg("Reviewer not supported"),
  failed: msg("Review failed"),
  skipped: msg("Review skipped"),
  canceled: msg("Review stopped"),
};

/** What a row shows for a review. A stale result never reads as a current one. */
export function implementationReviewLabel(
  review: Pick<ImplementationReview, "status" | "findings" | "omittedFindings" | "stale">,
  resolve: MFunctionType = mFallback,
): string {
  const label =
    review.status === "findings"
      ? resolve(
          msg("{count, plural, one {{count} review finding} other {{count} review findings}}", {
            count: (review.findings?.length ?? 0) + (review.omittedFindings ?? 0),
          }),
        )
      : resolve(STATUS_LABELS[review.status]);
  return review.stale === true ? resolve(msg("{label} · out of date", { label })) : label;
}

export type ImplementationReviewTone = "active" | "clean" | "attention" | "failed" | "muted";

export function implementationReviewTone(
  review: Pick<ImplementationReview, "status" | "stale">,
): ImplementationReviewTone {
  if (review.stale === true) return "attention";
  switch (review.status) {
    case "waiting":
    case "running":
      return "active";
    case "clean":
      return "clean";
    case "findings":
      return "attention";
    case "failed":
      return "failed";
    default:
      return "muted";
  }
}

const REASONS: Record<ImplementationReviewReason | ImplementationReviewError["reason"], string> = {
  same_provider: msg("This model comes from the provider that wrote the changes."),
  reviewer_unsupported: msg("This provider cannot prove that it reviews without tools."),
  reviewer_off: msg("This provider is turned off for this project."),
  reviewer_changed: msg(
    "This reviewer does not send to the address that was approved. Nothing was sent.",
  ),
  remote_task: msg("This task ran in a linked environment, so its changes are not here."),
  task_active: msg("This task is still working."),
  shared_checkout: msg(
    "This task shared a folder with its parent, so its changes cannot be told apart. You can still start a review yourself.",
  ),
  checkout_missing: msg("The folder this task worked in is gone."),
  baseline_missing: msg("There is no snapshot from before this task to compare with."),
  no_changes: msg("This task has no changes to review."),
  too_large: msg("These changes are too large to review in one piece."),
  binary_files: msg("These changes include binary files, which a review cannot read."),
  submodules: msg("These changes touch a submodule, which a review cannot read."),
  multiple_repositories: msg("This task worked in more than one repository."),
  changes_outside_folder: msg("The repository has changes outside this task's folder."),
  large_file_pointers: msg("These changes include Git LFS files, which a review cannot read."),
  snapshot_failed: msg("The changes could not be read."),
  setting_changed: msg("The project's approved reviewer changed after this task started."),
  task_not_completed: msg("The task did not finish."),
  thread_closed: msg("The parent thread was archived or deleted."),
  skipped_by_user: msg("You skipped this review."),
  reviewer_failed: msg("The provider did not return a review."),
  invalid_reply: msg("The provider's reply was not a usable review."),
  server_restarted: msg("The server restarted before the review finished. Nothing was sent again."),
  task_not_found: msg("This task no longer exists."),
  already_running: msg("Another review of this task has already started."),
  snapshot_changed: msg("The changes moved on. Check them again before you share them."),
  internal: msg("The review could not start. Try again."),
};

export const implementationReviewReason = (
  reason: ImplementationReviewReason | ImplementationReviewError["reason"],
  resolve: MFunctionType = mFallback,
): string => resolve(REASONS[reason]);

const isReviewError = Schema.is(ImplementationReviewError);

/** The server's reason for refusing a request, or null for any other failure. */
export const implementationReviewRefusal = (
  error: unknown,
): ImplementationReviewError["reason"] | null => (isReviewError(error) ? error.reason : null);
