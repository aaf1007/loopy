import type { SelectedLineRange } from "@pierre/diffs";
import type { ComposerContextId, SentReviewComment } from "@t3tools/contracts";

import { reviewCommentFromRecord } from "./lib/composerContextRecords";
import {
  anchorReviewComments,
  type ReviewCommentContext,
  type ReviewCommentPlacement,
  type ReviewCommentView,
} from "./reviewCommentContext";

export type SentReviewCommentProgress =
  | "sent"
  | "open"
  | "possibly-addressed"
  | "outside"
  | "resolved";

export interface PlacedSentReviewComment {
  readonly contextId: ComposerContextId;
  /** As it reads in the diff now; the stored comment never changes. */
  readonly comment: ReviewCommentContext;
  readonly progress: SentReviewCommentProgress;
  /** Whether the diff shows it. */
  readonly placed: boolean;
  readonly fileKey?: string | undefined;
  readonly range?: SelectedLineRange | undefined;
}

// A turn, commit or tool call diff never changes, so it says nothing about a later fix.
const CHANGING_SECTIONS: ReadonlySet<string> = new Set(["unstaged", "branch"]);

function sentProgress(
  { record, runFinished }: SentReviewComment,
  status: Exclude<ReviewCommentPlacement["status"], "unknown">,
): SentReviewCommentProgress {
  if (!runFinished || !CHANGING_SECTIONS.has(record.sectionId)) return "sent";
  if (status === "placed") return "open";
  return status === "gone" ? "possibly-addressed" : "outside";
}

/**
 * Where the section's sent comments are in the diff as it is now, and what came of them. It
 * depends only on the comment and the diff, so every client looking at the same diff agrees.
 */
export function placeSentReviewComments(
  sentComments: ReadonlyArray<SentReviewComment>,
  view: ReviewCommentView,
): ReadonlyArray<PlacedSentReviewComment> {
  const sentById = new Map(
    sentComments.map((sent) => [reviewCommentFromRecord(sent.record).id, sent]),
  );
  return anchorReviewComments(
    sentComments.map(({ record }) => reviewCommentFromRecord(record)),
    view,
  ).flatMap(({ status, comment, fileKey, range }): PlacedSentReviewComment[] => {
    const sent = sentById.get(comment.id)!;
    const { contextId } = sent.record;
    if (sent.resolved) return [{ contextId, comment, progress: "resolved", placed: false }];
    if (status === "unknown") return [];
    return [
      {
        contextId,
        comment,
        progress: sentProgress(sent, status),
        placed: status === "placed",
        fileKey,
        range,
      },
    ];
  });
}
