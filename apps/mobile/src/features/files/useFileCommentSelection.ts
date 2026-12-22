import { useNavigation } from "@react-navigation/native";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useMemo, useState } from "react";

import { scopedThreadKey } from "../../lib/scopedEntities";
import { useComposerDraft } from "../../state/use-composer-drafts";
import {
  clearReviewCommentTarget,
  completeReviewCommentRange,
  formatReviewSelectedRangeLabel,
  isFileComment,
  isSameScope,
  nextReviewSheetId,
  parseReviewInlineComments,
  type ReviewCommentSelectionScope,
  type ReviewCommentTarget,
  reviewCommentSelectionScope,
  setReviewCommentTarget,
  startReviewCommentRange,
  useReviewCommentSelection,
} from "../review/reviewCommentSelection";
import { nativeSourceRowId } from "./nativeSourceFileAdapter";
import { prepareSourceFileDocument } from "./source-file-document";

/** One-based and inclusive. */
export interface SourceLineRange {
  readonly start: number;
  readonly end: number;
}

const SECTION_TITLE = "File comment";

function fileCommentTarget(
  filePath: string,
  contents: string,
  range: SourceLineRange,
): ReviewCommentTarget {
  const lines = prepareSourceFileDocument(contents)
    .lines.slice(range.start - 1, range.end)
    .map((content, index) => ({
      kind: "line" as const,
      id: nativeSourceRowId(range.start - 1 + index),
      change: "context" as const,
      oldLineNumber: null,
      newLineNumber: range.start + index,
      content,
      additionTokenIndex: null,
      deletionTokenIndex: null,
      comparison: null,
    }));
  return {
    sectionId: `file:${filePath}`,
    sectionTitle: SECTION_TITLE,
    filePath,
    lines,
    startIndex: 0,
    endIndex: lines.length - 1,
    fileContents: contents,
  };
}

/** Picks lines of an open file for a comment, the way Review picks lines of a diff. */
export function useFileCommentSelection(input: {
  readonly environmentId: EnvironmentId | null;
  readonly threadId: ThreadId | null;
  readonly path: string | null;
  /** The whole file, or null while its lines are not on screen. */
  readonly contents: string | null;
}) {
  const { environmentId, threadId, path } = input;
  const gt = useGT();
  const navigation = useNavigation();
  const [sheetId] = useState(nextReviewSheetId);
  const threadKey =
    environmentId !== null && threadId !== null ? scopedThreadKey(environmentId, threadId) : null;
  const draft = useComposerDraft(threadKey);
  // The viewer breaks lines at a lone carriage return and web does not, so numbers would differ.
  const contents = useMemo(
    () => (input.contents === null || /\r(?!\n)/.test(input.contents) ? null : input.contents),
    [input.contents],
  );
  // The contents belong to the scope, so a file that changes on disk drops the selection.
  const scope = reviewCommentSelectionScope(
    sheetId,
    threadKey,
    path === null || contents === null ? null : { id: `file:${path}`, content: contents },
  );
  const { target, pending } = useReviewCommentSelection(scope);
  const [startingScope, setStartingScope] = useState<ReviewCommentSelectionScope | null>(null);
  const range = target !== null && target.lines.length > 1 ? target : null;
  const isStarting = range === null && pending === null && isSameScope(startingScope, scope);

  const clear = () => {
    setStartingScope(null);
    clearReviewCommentTarget();
  };
  const openComment = () => {
    if (environmentId === null || threadId === null) return;
    navigation.navigate("ThreadReviewComment", { environmentId, threadId });
  };
  const startRange = (line: number) => {
    if (scope === null || path === null) return;
    setStartingScope(null);
    startReviewCommentRange(scope, {
      sectionId: `file:${path}`,
      sectionTitle: SECTION_TITLE,
      filePath: path,
      lines: [],
      lineIndex: line - 1,
      rowId: nativeSourceRowId(line - 1),
    });
  };
  const pressLine = (line: number) => {
    if (scope === null || path === null || contents === null) return;
    if (isStarting) {
      startRange(line);
      return;
    }
    const anchor = pending === null ? line : pending.lineIndex + 1;
    const next = fileCommentTarget(path, contents, {
      start: Math.min(anchor, line),
      end: Math.max(anchor, line),
    });
    if (pending !== null) {
      completeReviewCommentRange(scope, next);
      return;
    }
    setReviewCommentTarget(scope, next);
    openComment();
  };

  const selectedLines: SourceLineRange | null =
    range !== null
      ? { start: range.lines[0]!.newLineNumber!, end: range.lines.at(-1)!.newLineNumber! }
      : pending !== null
        ? { start: pending.lineIndex + 1, end: pending.lineIndex + 1 }
        : null;

  return {
    available: scope !== null,
    /** Comments on this file waiting in the thread's draft. */
    count: parseReviewInlineComments(draft.text, draft.context).filter(
      (comment) => comment.filePath === path && isFileComment(comment),
    ).length,
    selectedLines,
    action:
      range !== null
        ? {
            title: gt("Comment on {range}", { range: formatReviewSelectedRangeLabel(range) }),
            onOpenComment: openComment,
          }
        : pending !== null
          ? { title: gt("Select range end"), onOpenComment: null }
          : isStarting
            ? { title: gt("Select range start"), onOpenComment: null }
            : null,
    /** The next line pressed starts a range. */
    start: () => {
      clearReviewCommentTarget();
      setStartingScope(scope);
    },
    startRange,
    pressLine,
    clear,
  };
}
