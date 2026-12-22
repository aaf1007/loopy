import type {
  AnnotationSide,
  CodeViewDiffItem,
  CodeViewItem,
  DiffLineAnnotation,
  FileDiffMetadata,
  SelectedLineRange,
} from "@pierre/diffs";
import type { CodeViewHandle, CodeViewProps } from "@pierre/diffs/react";
import type { EnvironmentId, ProjectId, ScopedThreadRef } from "@t3tools/contracts";
import { useMessages } from "gt-react";
import { useState, type ReactNode, type Ref } from "react";

import { type DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { reviewCommentContextLabel } from "~/lib/composerContextRecords";
import { fnv1a32, resolveFileDiffPath } from "~/lib/diffRendering";
import {
  anchorReviewComments,
  buildDiffReviewComment,
  type ReviewCommentContext,
  type ReviewCommentView,
} from "~/reviewCommentContext";
import type { PlacedSentReviewComment } from "~/sentReviewComments";

import { nextFileCommentId } from "../files/fileCommentAnnotations";
import { DiffCommentAnnotation } from "./DiffCommentAnnotation";
import { SentCommentBadge } from "./SentCommentBadge";
import type { SetSentCommentResolved } from "./useSentReviewComments";
import { StyledDiffCodeView, type StyledDiffCodeViewOptions } from "./StyledDiffCodeView";

interface DiffCommentAnnotationEntry {
  id: string;
  kind: "draft" | "comment";
  rangeLabel: string;
  text: string;
  /** Set on a comment that was already sent. */
  sent?: PlacedSentReviewComment;
}

interface DiffCommentAnnotationGroup {
  entries: DiffCommentAnnotationEntry[];
}

type DiffCommentLineAnnotation = DiffLineAnnotation<DiffCommentAnnotationGroup>;
export type AnnotatableCodeViewHandle = CodeViewHandle<DiffCommentAnnotationGroup, undefined>;
const EMPTY_REVIEW_COMMENTS: ReadonlyArray<ReviewCommentContext> = [];

function annotationSide(range: SelectedLineRange): AnnotationSide {
  return (range.endSide ?? range.side) === "deletions" ? "deletions" : "additions";
}

function appendAnnotationEntry(
  annotations: ReadonlyArray<DiffCommentLineAnnotation>,
  range: SelectedLineRange,
  entry: DiffCommentAnnotationEntry,
): DiffCommentLineAnnotation[] {
  const side = annotationSide(range);
  const annotationIndex = annotations.findIndex(
    (annotation) => annotation.side === side && annotation.lineNumber === range.end,
  );
  if (annotationIndex < 0) {
    return [
      ...annotations,
      {
        side,
        lineNumber: range.end,
        metadata: { entries: [entry] },
      },
    ];
  }
  return annotations.map((annotation, index) =>
    index === annotationIndex
      ? {
          ...annotation,
          metadata: { entries: [...annotation.metadata.entries, entry] },
        }
      : annotation,
  );
}

interface AnnotatableCodeViewProps {
  environmentId?: EnvironmentId | undefined;
  projectId?: ProjectId | null | undefined;
  codeViewKey: string;
  files: ReadonlyArray<{
    fileDiff: FileDiffMetadata;
    filePath: string;
    fileKey: string;
    fileVersion: number;
    collapsed: boolean;
  }>;
  /** The whole diff, also the files that `files` leaves out. */
  reviewView: ReviewCommentView;
  sectionTitle: string;
  composerDraftTarget: ScopedThreadRef | DraftId;
  sentComments: ReadonlyArray<PlacedSentReviewComment>;
  onSentCommentResolved: SetSentCommentResolved | null;
  options: StyledDiffCodeViewOptions<DiffCommentAnnotationGroup>;
  viewerRef?: Ref<AnnotatableCodeViewHandle>;
  onScroll?: CodeViewProps<DiffCommentAnnotationGroup, undefined>["onScroll"];
  className?: string;
  renderCodeViewFooter?: () => ReactNode;
  unsafeCSSExtra?: string;
  renderHeaderMetadata?: (fileDiff: FileDiffMetadata) => ReactNode;
  renderHeaderFilenameSuffix: (fileDiff: FileDiffMetadata) => ReactNode;
  renderHeaderPrefix: (
    fileDiff: FileDiffMetadata,
    fileKey: string,
    collapsed: boolean,
  ) => ReactNode;
  onFileCollapsedChange: (fileKey: string, collapsed: boolean) => void;
}

interface DiffSelectionContext {
  item: CodeViewItem<DiffCommentAnnotationGroup>;
}

export function AnnotatableCodeView({
  environmentId,
  projectId,
  codeViewKey,
  files,
  reviewView,
  sectionTitle,
  composerDraftTarget,
  sentComments,
  onSentCommentResolved,
  options,
  viewerRef,
  onScroll,
  className,
  renderCodeViewFooter,
  unsafeCSSExtra,
  renderHeaderMetadata,
  renderHeaderFilenameSuffix,
  renderHeaderPrefix,
  onFileCollapsedChange,
}: AnnotatableCodeViewProps) {
  const messages = useMessages();
  const addReviewComment = useComposerDraftStore((store) => store.addReviewComment);
  const removeReviewComment = useComposerDraftStore((store) => store.removeReviewComment);
  const resolveReviewComment = useComposerDraftStore((store) => store.resolveReviewComment);
  const reviewComments = useComposerDraftStore(
    (store) => store.getComposerDraft(composerDraftTarget)?.reviewComments ?? EMPTY_REVIEW_COMMENTS,
  );
  const [selectedLines, setSelectedLines] = useState<{
    id: string;
    range: SelectedLineRange;
  } | null>(null);
  const [draft, setDraft] = useState<ReviewCommentContext | null>(null);
  const [draftText, setDraftText] = useState("");

  const [draftPlacement] = draft ? anchorReviewComments([draft], reviewView) : [];
  if (draftPlacement && draftPlacement.comment !== draft) setDraft(draftPlacement.comment);
  const draftFile =
    draftPlacement?.status === "placed"
      ? files.find((file) => file.fileKey === draftPlacement.fileKey)
      : undefined;
  const placements = anchorReviewComments(reviewComments, reviewView);
  const items: CodeViewDiffItem<DiffCommentAnnotationGroup>[] = files.map(
    ({ fileDiff, fileKey, fileVersion, collapsed }) => {
      const annotations = [
        ...sentComments.map((sent) => ({ ...sent, kind: "comment" as const, sent })),
        ...placements.map((placement) => ({
          ...placement,
          kind: "comment" as const,
          sent: undefined,
        })),
        ...(draftFile && draftPlacement
          ? [{ ...draftPlacement, kind: "draft" as const, sent: undefined }]
          : []),
      ].reduce<DiffCommentLineAnnotation[]>(
        (current, { comment, kind, range, sent, ...placement }) =>
          range && placement.fileKey === fileKey
            ? appendAnnotationEntry(current, range, {
                id: comment.id,
                kind,
                rangeLabel: comment.rangeLabel,
                text: comment.text,
                ...(sent ? { sent } : {}),
              })
            : current,
        [],
      );
      return {
        id: fileKey,
        type: "diff",
        fileDiff,
        annotations,
        collapsed,
        version: fnv1a32(
          `${fileVersion}:${collapsed ? "1" : "0"}:${annotations
            .flatMap(({ side, lineNumber, metadata }) =>
              metadata.entries.map(
                (entry) =>
                  `${entry.id}:${entry.sent?.progress ?? entry.kind}:${side}:${lineNumber}:${entry.rangeLabel}:${entry.text}`,
              ),
            )
            .join(":")}`,
        ),
      };
    },
  );

  const closeDraft = () => {
    setSelectedLines(null);
    setDraft(null);
    setDraftText("");
  };

  const submitDraft = (text: string) => {
    if (draft) addReviewComment(composerDraftTarget, { ...draft, text: text.trim() });
    closeDraft();
  };

  const beginComment = (range: SelectedLineRange | null, context: DiffSelectionContext) => {
    if (!range) return;
    const item = context.item;
    if (item.type !== "diff") return;
    const comment = buildDiffReviewComment({
      id: nextFileCommentId(),
      sectionId: reviewView.sectionId,
      sectionTitle,
      filePath: resolveFileDiffPath(item.fileDiff),
      fileDiff: item.fileDiff,
      range,
      text: "",
      repository: reviewView.repository,
      comparison: reviewView.comparison,
    });
    if (!comment) return;
    // The editor mounts again whenever its line moves, so it only takes a focus nothing else has.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    setDraftText("");
    setDraft(comment);
  };

  const renderSentEntry = (entry: DiffCommentAnnotationEntry, sent: PlacedSentReviewComment) => (
    <DiffCommentAnnotation
      key={entry.id}
      kind="comment"
      rangeLabel={entry.rangeLabel}
      text={entry.text}
      status={<SentCommentBadge progress={sent.progress} />}
      onCancel={closeDraft}
      onComment={submitDraft}
      {...(onSentCommentResolved
        ? { onResolve: () => onSentCommentResolved(sent.contextId, true) }
        : {})}
    />
  );

  const renderEntry = (entry: DiffCommentAnnotationEntry) => (
    <DiffCommentAnnotation
      key={entry.id}
      environmentId={environmentId}
      projectId={projectId}
      ownerKey={JSON.stringify([environmentId, composerDraftTarget, codeViewKey, entry.id])}
      kind={entry.kind}
      rangeLabel={entry.rangeLabel}
      text={entry.kind === "draft" ? draftText : entry.text}
      onTextChange={setDraftText}
      focusOnMount="if-free"
      onCancel={closeDraft}
      onComment={submitDraft}
      onResolve={() => {
        setSelectedLines(null);
        resolveReviewComment(composerDraftTarget, entry.id);
      }}
      onDelete={() => {
        setSelectedLines(null);
        removeReviewComment(composerDraftTarget, entry.id);
      }}
    />
  );

  return (
    <>
      {/* Its line left the diff, but what was typed has to stay within reach. */}
      {draft && !draftFile ? (
        <div className="shrink-0 border-b border-border/70">
          <p className="truncate px-3 pt-2 text-2xs text-muted-foreground">
            {reviewCommentContextLabel(draft, messages)}
          </p>
          {renderEntry({ id: draft.id, kind: "draft", rangeLabel: draft.rangeLabel, text: "" })}
        </div>
      ) : null}
      <StyledDiffCodeView<DiffCommentAnnotationGroup>
        key={codeViewKey}
        {...(viewerRef ? { viewerRef } : {})}
        {...(onScroll ? { onScroll } : {})}
        {...(className ? { className } : {})}
        {...(unsafeCSSExtra ? { unsafeCSSExtra } : {})}
        {...(renderHeaderMetadata
          ? {
              renderHeaderMetadata: (item: CodeViewItem<DiffCommentAnnotationGroup>) =>
                item.type === "diff" ? renderHeaderMetadata(item.fileDiff) : null,
            }
          : {})}
        {...(renderCodeViewFooter ? { renderCodeViewFooter } : {})}
        items={items}
        selectedLines={
          draft
            ? draftFile && draftPlacement?.range
              ? { id: draftFile.fileKey, range: draftPlacement.range }
              : null
            : selectedLines
        }
        onSelectedLinesChange={setSelectedLines}
        options={{
          ...options,
          enableGutterUtility: draft === null,
          enableLineSelection: draft === null,
          onGutterUtilityClick: beginComment,
          onItemCollapsedChange: (_item, nextItem) =>
            onFileCollapsedChange(nextItem.id, nextItem.collapsed === true),
        }}
        renderHeaderFilenameSuffix={(item) =>
          item.type === "diff" ? renderHeaderFilenameSuffix(item.fileDiff) : null
        }
        renderHeaderPrefix={(item) =>
          item.type === "diff"
            ? renderHeaderPrefix(item.fileDiff, item.id, item.collapsed === true)
            : null
        }
        renderAnnotation={(...[annotation]) => {
          const hasDraft = annotation.metadata.entries.some((entry) => entry.kind === "draft");
          return (
            <div
              className={hasDraft ? "py-1" : "divide-y divide-border/30 border-y border-border/30"}
            >
              {annotation.metadata.entries.map((entry) =>
                entry.sent ? renderSentEntry(entry, entry.sent) : renderEntry(entry),
              )}
            </div>
          );
        }}
      />
    </>
  );
}
