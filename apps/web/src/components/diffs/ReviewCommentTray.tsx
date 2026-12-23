import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { Check, ChevronRight, Trash2, Undo2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { reviewCommentContextLabel } from "~/lib/composerContextRecords";
import {
  anchorReviewComments,
  type ReviewCommentContext,
  type ReviewCommentView,
} from "~/reviewCommentContext";
import type { PlacedSentReviewComment } from "~/sentReviewComments";
import { textDirection } from "~/textDirection";

import { SentCommentBadge } from "./SentCommentBadge";
import type { SetSentCommentResolved } from "./useSentReviewComments";

const EMPTY_REVIEW_COMMENTS: ReadonlyArray<ReviewCommentContext> = [];

/**
 * Keeps the draft's comments on the lines the diff has now, and lists the ones it cannot show,
 * unsent or sent: those whose text is gone or elsewhere, and those that were resolved.
 */
export function ReviewCommentTray({
  composerDraftTarget,
  reviewView,
  sentComments,
  onSentCommentResolved,
}: {
  composerDraftTarget: ScopedThreadRef | DraftId;
  reviewView: ReviewCommentView;
  sentComments: ReadonlyArray<PlacedSentReviewComment>;
  onSentCommentResolved: SetSentCommentResolved | null;
}) {
  const gt = useGT();
  const [showsResolved, setShowsResolved] = useState(false);
  const comments = useComposerDraftStore(
    (store) => store.getComposerDraft(composerDraftTarget)?.reviewComments ?? EMPTY_REVIEW_COMMENTS,
  );
  const resolved = useComposerDraftStore(
    (store) =>
      store.getComposerDraft(composerDraftTarget)?.resolvedReviewComments ?? EMPTY_REVIEW_COMMENTS,
  );
  const updateReviewComments = useComposerDraftStore((store) => store.updateReviewComments);
  const resolveReviewComment = useComposerDraftStore((store) => store.resolveReviewComment);
  const reopenReviewComment = useComposerDraftStore((store) => store.reopenReviewComment);
  const removeReviewComment = useComposerDraftStore((store) => store.removeReviewComment);
  const removeResolvedReviewComment = useComposerDraftStore(
    (store) => store.removeResolvedReviewComment,
  );
  const placements = anchorReviewComments(comments, reviewView);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the persisted draft, which the composer shows and sends, has to follow the diff
  useEffect(() => {
    updateReviewComments(
      composerDraftTarget,
      placements.map((placement) => placement.comment),
    );
  }, [composerDraftTarget, placements, updateReviewComments]);

  const unplaced = placements.filter(
    ({ status, comment }) => status === "outside" || comment.possiblyAddressed,
  );
  const sentUnplaced = sentComments.filter(
    ({ placed, progress }) => !placed && progress !== "resolved",
  );
  const sentResolved = sentComments.filter(({ progress }) => progress === "resolved");
  const resolvedCount = resolved.length + sentResolved.length;
  if (unplaced.length + sentUnplaced.length + resolvedCount === 0) return null;
  return (
    <section
      aria-label={gt("Comments not shown in the diff")}
      className="max-h-48 shrink-0 overflow-y-auto border-b border-border/70 bg-muted/40 px-3 py-1.5 text-xs"
    >
      {unplaced.length + sentUnplaced.length > 0 ? (
        <ul>
          {sentUnplaced.map(({ contextId, comment, progress }) => (
            <TrayComment
              key={contextId}
              comment={comment}
              status={<SentCommentBadge progress={progress} />}
            >
              {onSentCommentResolved ? (
                <ResolveButton onClick={() => onSentCommentResolved(contextId, true)} />
              ) : null}
            </TrayComment>
          ))}
          {unplaced.map(({ comment }) => (
            <TrayComment
              key={comment.id}
              comment={comment}
              status={
                comment.possiblyAddressed ? (
                  <Badge variant="warning" size="sm">
                    {gt("Possibly addressed")}
                  </Badge>
                ) : (
                  <Badge variant="secondary" size="sm">
                    {gt("Not in this diff")}
                  </Badge>
                )
              }
              onDelete={() => removeReviewComment(composerDraftTarget, comment.id)}
            >
              <ResolveButton
                onClick={() => resolveReviewComment(composerDraftTarget, comment.id)}
              />
            </TrayComment>
          ))}
        </ul>
      ) : null}
      {resolvedCount > 0 ? (
        <>
          <Button
            variant="ghost-muted"
            size="xs"
            aria-expanded={showsResolved}
            onClick={() => setShowsResolved((shown) => !shown)}
          >
            <ChevronRight className={showsResolved ? "size-3 rotate-90" : "size-3"} />
            {gt("Resolved comments ({count})", { count: resolvedCount })}
          </Button>
          {showsResolved ? (
            <ul>
              {sentResolved.map(({ contextId, comment }) => (
                <TrayComment key={contextId} comment={comment}>
                  {onSentCommentResolved ? (
                    <ReopenButton onClick={() => onSentCommentResolved(contextId, false)} />
                  ) : null}
                </TrayComment>
              ))}
              {resolved.map((comment) => (
                <TrayComment
                  key={comment.id}
                  comment={comment}
                  onDelete={() => removeResolvedReviewComment(composerDraftTarget, comment.id)}
                >
                  <ReopenButton
                    onClick={() => reopenReviewComment(composerDraftTarget, comment.id)}
                  />
                </TrayComment>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

function ResolveButton({ onClick }: { onClick: () => void }) {
  const gt = useGT();
  return (
    <Button
      variant="ghost-muted"
      size="icon-xs"
      aria-label={gt("Resolve comment")}
      onClick={onClick}
    >
      <Check className="size-3" />
    </Button>
  );
}

function ReopenButton({ onClick }: { onClick: () => void }) {
  const gt = useGT();
  return (
    <Button
      variant="ghost-muted"
      size="icon-xs"
      aria-label={gt("Reopen comment")}
      onClick={onClick}
    >
      <Undo2 className="size-3" />
    </Button>
  );
}

function TrayComment({
  comment,
  status,
  onDelete,
  children,
}: {
  comment: ReviewCommentContext;
  status?: ReactNode;
  onDelete?: () => void;
  children: ReactNode;
}) {
  const gt = useGT();
  const messages = useMessages();
  return (
    <li className="py-0.5">
      <div className="flex min-w-0 items-center gap-2">
        {status}
        <Tooltip>
          <TooltipTrigger render={<span className="min-w-0 truncate text-muted-foreground" />}>
            {reviewCommentContextLabel(comment, messages)}
          </TooltipTrigger>
          <TooltipPopup side="top">{comment.filePath}</TooltipPopup>
        </Tooltip>
        <span className="ms-auto flex shrink-0">
          {children}
          {onDelete ? (
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label={gt("Delete comment")}
              onClick={onDelete}
            >
              <Trash2 className="size-3" />
            </Button>
          ) : null}
        </span>
      </div>
      <p className="whitespace-pre-wrap wrap-break-word" dir={textDirection(comment.text)}>
        {comment.text}
      </p>
    </li>
  );
}
