import type { FileDiffMetadata, SelectedLineRange, SelectionSide } from "@pierre/diffs";
import { PullRequestContextMetadata, type PullRequestReviewPosition } from "@t3tools/contracts";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { isLineInFileDiff } from "./components/pullRequest/pullRequestDiff.logic";
import { resolveFileDiffPath } from "./lib/diffRendering";
import {
  parseReviewExcerpt,
  placeReviewLines,
  reviewCommentFiles,
  reviewCommentAnchor,
  type DiffReviewLine,
  type ReviewCommentAnchor,
} from "./reviewCommentAnchor";

const ReviewCommentSelectionSchema = Schema.Struct({
  start: Schema.Number,
  side: Schema.Literals(["additions", "deletions"]),
  end: Schema.Number,
  endSide: Schema.Literals(["additions", "deletions"]),
});
type ReviewCommentSelection = typeof ReviewCommentSelectionSchema.Type;

export const ReviewCommentContextSchema = Schema.Struct({
  id: Schema.String,
  sectionId: Schema.String,
  sectionTitle: Schema.String,
  filePath: Schema.String,
  startIndex: Schema.Number,
  endIndex: Schema.Number,
  rangeLabel: Schema.String,
  text: Schema.String,
  diff: Schema.String,
  fenceLanguage: Schema.optional(Schema.String),
  selection: Schema.optional(ReviewCommentSelectionSchema),
  anchor: Schema.optional(
    Schema.Struct({
      basePath: Schema.NullOr(Schema.String),
      baseObjectId: Schema.optional(Schema.String),
      repository: Schema.NullOr(Schema.String),
      comparison: Schema.String,
    }),
  ),
  possiblyAddressed: Schema.optional(Schema.Boolean),
  pullRequest: Schema.optional(PullRequestContextMetadata),
});

export interface ReviewCommentContext {
  readonly id: string;
  readonly sectionId: string;
  readonly sectionTitle: string;
  readonly filePath: string;
  readonly startIndex: number;
  readonly endIndex: number;
  readonly rangeLabel: string;
  readonly text: string;
  readonly diff: string;
  readonly fenceLanguage?: string | undefined;
  readonly selection?: ReviewCommentSelection | undefined;
  readonly anchor?: ReviewCommentAnchor | undefined;
  /** The commented text is no longer in the diff the comment was made on. */
  readonly possiblyAddressed?: boolean | undefined;
  readonly pullRequest?: PullRequestContextMetadata | undefined;
}

export function formatReviewCommentFence(language: string, contents: string): string {
  const longestBacktickRun = Math.max(
    0,
    ...Array.from(contents.matchAll(/`+/g), (match) => match[0].length),
  );
  const fence = "`".repeat(Math.max(3, longestBacktickRun + 1));
  return [`${fence}${language}`, contents.trimEnd(), fence].join("\n");
}

export function buildFileReviewComment(input: {
  id: string;
  filePath: string;
  startLine: number;
  endLine: number;
  text: string;
  contents: string;
}): ReviewCommentContext {
  const startLine = Math.max(1, Math.min(input.startLine, input.endLine));
  const endLine = Math.max(startLine, Math.max(input.startLine, input.endLine));
  const selectedLines = input.contents.split("\n").slice(startLine - 1, endLine);
  return {
    id: input.id,
    sectionId: `file:${input.filePath}`,
    // oxlint-disable-next-line t3code/no-untranslated-copy -- stored in the review comment record sent to the agent
    sectionTitle: "File comment",
    filePath: input.filePath,
    startIndex: startLine - 1,
    endIndex: endLine - 1,
    // oxlint-disable-next-line t3code/no-untranslated-copy -- stored in the review comment record sent to the agent
    rangeLabel: startLine === endLine ? `L${startLine}` : `L${startLine} to L${endLine}`,
    text: input.text.trim(),
    diff: selectedLines.join("\n"),
    fenceLanguage: inferReviewCommentFenceLanguage(input.filePath),
  };
}

export function inferReviewCommentFenceLanguage(filePath: string): string {
  const normalizedPath = filePath.replaceAll("\\", "/");
  const fileName = normalizedPath.slice(normalizedPath.lastIndexOf("/") + 1).toLowerCase();
  const extensionIndex = fileName.lastIndexOf(".");
  if (extensionIndex > 0 && extensionIndex < fileName.length - 1) {
    return fileName.slice(extensionIndex + 1);
  }
  if (fileName.startsWith(".") && fileName.length > 1) {
    return fileName.slice(1);
  }
  return "text";
}

function stripTrailingNewline(value: string): string {
  return value.endsWith("\n") ? value.slice(0, -1) : value;
}

function buildDiffReviewLines(
  fileDiff: FileDiffMetadata,
  includeExpandedContext: boolean,
  slice?: { readonly startIndex: number; readonly endIndex: number },
): ReadonlyArray<DiffReviewLine> {
  const rows: DiffReviewLine[] = [];
  let rowIndex = 0;
  let oldContextStart = 1;
  let newContextStart = 1;
  const pushRow = (row: DiffReviewLine) => {
    if (!slice || (rowIndex >= slice.startIndex && rowIndex <= slice.endIndex)) {
      rows.push(row);
    }
    rowIndex += 1;
  };
  const pushContextGap = (oldStart: number, newStart: number, lineCount: number) => {
    const count = Math.max(0, lineCount);
    const firstOffset = slice ? Math.max(0, slice.startIndex - rowIndex) : 0;
    const lastOffset = slice ? Math.min(count - 1, slice.endIndex - rowIndex) : count - 1;
    for (let offset = firstOffset; offset <= lastOffset; offset += 1) {
      rows.push({
        change: "context",
        oldLineNumber: oldStart + offset,
        newLineNumber: newStart + offset,
        content: stripTrailingNewline(fileDiff.additionLines[newStart + offset - 1] ?? ""),
      });
    }
    rowIndex += count;
  };

  for (const hunk of fileDiff.hunks) {
    if (includeExpandedContext) {
      const oldHunkStart = hunk.deletionStart + (hunk.deletionCount === 0 ? 1 : 0);
      const newHunkStart = hunk.additionStart + (hunk.additionCount === 0 ? 1 : 0);
      const contextLines = Math.min(oldHunkStart - oldContextStart, newHunkStart - newContextStart);
      pushContextGap(oldContextStart, newContextStart, contextLines);
    }

    let oldLineNumber = hunk.deletionStart;
    let newLineNumber = hunk.additionStart;
    let deletionLineIndex = hunk.deletionLineIndex;
    let additionLineIndex = hunk.additionLineIndex;

    for (const segment of hunk.hunkContent) {
      if (segment.type === "context") {
        for (let index = 0; index < segment.lines; index += 1) {
          pushRow({
            change: "context",
            oldLineNumber,
            newLineNumber,
            content: stripTrailingNewline(
              fileDiff.additionLines[additionLineIndex] ??
                fileDiff.deletionLines[deletionLineIndex] ??
                "",
            ),
          });
          oldLineNumber += 1;
          newLineNumber += 1;
          deletionLineIndex += 1;
          additionLineIndex += 1;
        }
        continue;
      }

      for (let index = 0; index < segment.deletions; index += 1) {
        pushRow({
          change: "delete",
          oldLineNumber,
          newLineNumber: null,
          content: stripTrailingNewline(fileDiff.deletionLines[deletionLineIndex] ?? ""),
        });
        oldLineNumber += 1;
        deletionLineIndex += 1;
      }

      for (let index = 0; index < segment.additions; index += 1) {
        pushRow({
          change: "add",
          oldLineNumber: null,
          newLineNumber,
          content: stripTrailingNewline(fileDiff.additionLines[additionLineIndex] ?? ""),
        });
        newLineNumber += 1;
        additionLineIndex += 1;
      }
    }

    oldContextStart = hunk.deletionStart + hunk.deletionCount;
    newContextStart = hunk.additionStart + hunk.additionCount;
    if (hunk.deletionCount === 0) oldContextStart += 1;
    if (hunk.additionCount === 0) newContextStart += 1;
  }

  if (includeExpandedContext) {
    const trailingLines = Math.min(
      fileDiff.deletionLines.length - oldContextStart + 1,
      fileDiff.additionLines.length - newContextStart + 1,
    );
    pushContextGap(oldContextStart, newContextStart, trailingLines);
  }

  return rows;
}

function getDiffReviewSelectionPoint(
  line: DiffReviewLine,
): { lineNumber: number; side: SelectionSide } | null {
  if (line.change === "delete" && line.oldLineNumber !== null) {
    return { lineNumber: line.oldLineNumber, side: "deletions" };
  }
  if (line.newLineNumber !== null) {
    return { lineNumber: line.newLineNumber, side: "additions" };
  }
  if (line.oldLineNumber !== null) {
    return { lineNumber: line.oldLineNumber, side: "deletions" };
  }
  return null;
}

export function restoreDiffReviewCommentRange(
  fileDiff: FileDiffMetadata,
  comment: ReviewCommentContext,
): SelectedLineRange | null {
  if (comment.selection) return comment.selection;

  const includeExpandedContext = !fileDiff.isPartial;
  const startLine = buildDiffReviewLines(fileDiff, includeExpandedContext, {
    startIndex: comment.startIndex,
    endIndex: comment.startIndex,
  })[0];
  const endLine =
    comment.endIndex === comment.startIndex
      ? startLine
      : buildDiffReviewLines(fileDiff, includeExpandedContext, {
          startIndex: comment.endIndex,
          endIndex: comment.endIndex,
        })[0];
  if (!startLine || !endLine) return null;
  const start = getDiffReviewSelectionPoint(startLine);
  const end = getDiffReviewSelectionPoint(endLine);
  if (!start || !end) return null;
  return {
    start: start.lineNumber,
    side: start.side,
    end: end.lineNumber,
    endSide: end.side,
  };
}

function findDiffReviewLineIndex(
  fileDiff: FileDiffMetadata,
  lineNumber: number,
  side: SelectionSide | undefined,
  includeExpandedContext = !fileDiff.isPartial,
): number {
  const findOnSide = (selectedSide: "left" | "right") => {
    let rowIndex = 0;
    let oldContextStart = 1;
    let newContextStart = 1;
    const findContextIndex = (oldStart: number, newStart: number, lineCount: number) => {
      const count = Math.max(0, lineCount);
      const selectedStart = selectedSide === "left" ? oldStart : newStart;
      const offset = lineNumber - selectedStart;
      return offset >= 0 && offset < count ? rowIndex + offset : -1;
    };

    for (const hunk of fileDiff.hunks) {
      if (includeExpandedContext) {
        const oldContextEnd = hunk.deletionStart + (hunk.deletionCount === 0 ? 1 : 0);
        const newContextEnd = hunk.additionStart + (hunk.additionCount === 0 ? 1 : 0);
        const contextLines = Math.min(
          oldContextEnd - oldContextStart,
          newContextEnd - newContextStart,
        );
        const contextIndex = findContextIndex(oldContextStart, newContextStart, contextLines);
        if (contextIndex >= 0) return contextIndex;
        rowIndex += Math.max(0, contextLines);
      }

      let oldLineNumber = hunk.deletionStart;
      let newLineNumber = hunk.additionStart;
      for (const segment of hunk.hunkContent) {
        if (segment.type === "context") {
          const contextIndex = findContextIndex(oldLineNumber, newLineNumber, segment.lines);
          if (contextIndex >= 0) return contextIndex;
          rowIndex += segment.lines;
          oldLineNumber += segment.lines;
          newLineNumber += segment.lines;
          continue;
        }

        if (
          selectedSide === "left" &&
          lineNumber >= oldLineNumber &&
          lineNumber < oldLineNumber + segment.deletions
        ) {
          return rowIndex + lineNumber - oldLineNumber;
        }
        rowIndex += segment.deletions;
        oldLineNumber += segment.deletions;

        if (
          selectedSide === "right" &&
          lineNumber >= newLineNumber &&
          lineNumber < newLineNumber + segment.additions
        ) {
          return rowIndex + lineNumber - newLineNumber;
        }
        rowIndex += segment.additions;
        newLineNumber += segment.additions;
      }

      oldContextStart = hunk.deletionStart + hunk.deletionCount;
      newContextStart = hunk.additionStart + hunk.additionCount;
      if (hunk.deletionCount === 0) oldContextStart += 1;
      if (hunk.additionCount === 0) newContextStart += 1;
    }

    if (!includeExpandedContext) return -1;
    const trailingLines = Math.min(
      fileDiff.deletionLines.length - oldContextStart + 1,
      fileDiff.additionLines.length - newContextStart + 1,
    );
    return findContextIndex(oldContextStart, newContextStart, trailingLines);
  };

  if (side) return findOnSide(side === "deletions" ? "left" : "right");
  const additionIndex = findOnSide("right");
  return additionIndex >= 0 ? additionIndex : findOnSide("left");
}

export function resolveDiffReviewPosition(
  fileDiff: FileDiffMetadata,
  lineNumber: number,
  side: SelectionSide | undefined,
): PullRequestReviewPosition | null {
  const lineIndex = findDiffReviewLineIndex(fileDiff, lineNumber, side);
  if (lineIndex < 0) return null;
  const line = buildDiffReviewLines(fileDiff, !fileDiff.isPartial, {
    startIndex: lineIndex,
    endIndex: lineIndex,
  })[0];
  if (line === undefined) return null;

  // An explicit selection must not resolve to a same-numbered line on the other side.
  if (
    (side === "additions" && line.newLineNumber !== lineNumber) ||
    (side === "deletions" && line.oldLineNumber !== lineNumber)
  ) {
    return null;
  }

  switch (line.change) {
    case "add":
      return line.newLineNumber === null ? null : { kind: "added", newLine: line.newLineNumber };
    case "delete":
      return line.oldLineNumber === null ? null : { kind: "deleted", oldLine: line.oldLineNumber };
    case "context":
      // An expanded file also shows the gaps between hunks, and GitHub rejects a whole review
      // over one comment anchored there.
      return line.oldLineNumber === null ||
        line.newLineNumber === null ||
        !isLineInFileDiff(fileDiff, "right", line.newLineNumber)
        ? null
        : {
            kind: "context",
            oldLine: line.oldLineNumber,
            newLine: line.newLineNumber,
            side: side === "deletions" ? "left" : "right",
          };
  }
}

function reviewHunkIndex(fileDiff: FileDiffMetadata, position: PullRequestReviewPosition): number {
  const [side, line] =
    position.kind === "deleted"
      ? (["left", position.oldLine] as const)
      : (["right", position.newLine] as const);
  return fileDiff.hunks.findIndex((hunk) =>
    side === "left"
      ? line >= hunk.deletionStart && line < hunk.deletionStart + hunk.deletionCount
      : line >= hunk.additionStart && line < hunk.additionStart + hunk.additionCount,
  );
}

/**
 * Where a review comment on `range` is anchored. With `ranged`, a selection inside one hunk
 * keeps its first line, in diff order, as `startPosition`, because hosts refuse a range that
 * crosses hunks. Otherwise the comment sits on the line the selection ended on.
 */
export function resolveDiffReviewAnchor(
  fileDiff: FileDiffMetadata,
  range: SelectedLineRange,
  ranged: boolean,
): {
  readonly position: PullRequestReviewPosition;
  readonly startPosition?: PullRequestReviewPosition;
} | null {
  const endSide = range.endSide ?? range.side;
  const last = resolveDiffReviewPosition(fileDiff, range.end, endSide);
  if (last === null) return null;
  const first = ranged ? resolveDiffReviewPosition(fileDiff, range.start, range.side) : null;
  if (first === null) return { position: last };
  const startIndex = findDiffReviewLineIndex(fileDiff, range.start, range.side);
  const endIndex = findDiffReviewLineIndex(fileDiff, range.end, endSide);
  if (startIndex === endIndex) return { position: last };
  const [start, end] = startIndex < endIndex ? [first, last] : [last, first];
  const hunk = reviewHunkIndex(fileDiff, end);
  return hunk >= 0 && reviewHunkIndex(fileDiff, start) === hunk
    ? { position: end, startPosition: start }
    : { position: last };
}

function getDiffRange(
  lines: ReadonlyArray<DiffReviewLine>,
  key: "oldLineNumber" | "newLineNumber",
): { start: number; count: number } {
  const numberedLines = lines.filter((line) => line[key] !== null);
  return {
    start: numberedLines[0]?.[key] ?? 0,
    count: numberedLines.length,
  };
}

function getDiffChangeMarker(change: DiffReviewLine["change"]): string {
  if (change === "add") return "+";
  if (change === "delete") return "-";
  return " ";
}

function formatDiffReviewRangeLabel(lines: ReadonlyArray<DiffReviewLine>): string {
  const firstLine = lines[0];
  const lastLine = lines.at(-1);
  if (!firstLine || !lastLine) return "line";
  const firstNumber = firstLine.newLineNumber ?? firstLine.oldLineNumber;
  const lastNumber = lastLine.newLineNumber ?? lastLine.oldLineNumber;
  if (firstNumber === null || lastNumber === null) {
    return lines.length === 1 ? "line" : `${lines.length} lines`;
  }

  const firstMarker = getDiffChangeMarker(firstLine.change).trim();
  const marker =
    firstMarker.length > 0 && lines.every((line) => line.change === firstLine.change)
      ? firstMarker
      : "";
  return firstNumber === lastNumber
    ? `${marker}${firstNumber}`
    : `${marker}${firstNumber} to ${marker}${lastNumber}`;
}

function describeDiffReviewLines(lines: ReadonlyArray<DiffReviewLine>) {
  const oldRange = getDiffRange(lines, "oldLineNumber");
  const newRange = getDiffRange(lines, "newLineNumber");
  return {
    rangeLabel: formatDiffReviewRangeLabel(lines),
    diff: [
      `@@ -${oldRange.start},${oldRange.count} +${newRange.start},${newRange.count} @@`,
      ...lines.map((line) => `${getDiffChangeMarker(line.change)}${line.content}`),
    ].join("\n"),
  };
}

export function diffReviewSelectionId(fileKey: string, range: SelectedLineRange): string {
  return `${fileKey}:${range.side ?? "additions"}:${range.start}:${range.endSide ?? range.side ?? "additions"}:${range.end}`;
}

export function buildDiffReviewComment(input: {
  id: string;
  sectionId: string;
  sectionTitle: string;
  filePath: string;
  fileDiff: FileDiffMetadata;
  range: SelectedLineRange;
  text: string;
  /** Set where the diff can change under the comment, so `anchorReviewComments` can follow it. */
  repository?: string | null | undefined;
  comparison?: string | undefined;
}): ReviewCommentContext | null {
  const includeExpandedContext = !input.fileDiff.isPartial;
  const startIndex = findDiffReviewLineIndex(
    input.fileDiff,
    input.range.start,
    input.range.side,
    includeExpandedContext,
  );
  const endIndex = findDiffReviewLineIndex(
    input.fileDiff,
    input.range.end,
    input.range.endSide ?? input.range.side,
    includeExpandedContext,
  );
  if (startIndex < 0 || endIndex < 0) return null;

  const normalizedStartIndex = Math.min(startIndex, endIndex);
  const normalizedEndIndex = Math.max(startIndex, endIndex);
  const selectedLines = buildDiffReviewLines(input.fileDiff, includeExpandedContext, {
    startIndex: normalizedStartIndex,
    endIndex: normalizedEndIndex,
  });

  return {
    id: input.id,
    sectionId: input.sectionId,
    sectionTitle: input.sectionTitle,
    filePath: input.filePath,
    startIndex: normalizedStartIndex,
    endIndex: normalizedEndIndex,
    ...describeDiffReviewLines(selectedLines),
    text: input.text.trim(),
    fenceLanguage: "diff",
    selection: {
      start: input.range.start,
      side: input.range.side ?? "additions",
      end: input.range.end,
      endSide: input.range.endSide ?? input.range.side ?? "additions",
    },
    ...(input.comparison === undefined
      ? {}
      : {
          anchor: reviewCommentAnchor(input.fileDiff, {
            repository: input.repository ?? null,
            comparison: input.comparison,
          }),
        }),
  };
}

/** Only a `loaded` list or file proves that what it lacks is gone; `partial` was cut short. */
export type ReviewDiffState = "loaded" | "loading" | "partial";

export interface ReviewCommentViewFile {
  readonly fileDiff: FileDiffMetadata;
  readonly fileKey: string;
  readonly state: ReviewDiffState;
}

/** A diff as the user is looking at it now. */
export interface ReviewCommentView {
  readonly sectionId: string;
  readonly repository: string | null;
  /** What is compared, so text missing from another comparison is not taken as addressed. */
  readonly comparison: string;
  readonly files: ReadonlyArray<ReviewCommentViewFile>;
  /** Whether `files` lists every changed file. */
  readonly state: ReviewDiffState;
}

export interface ReviewCommentPlacement {
  /**
   * `placed` is on a line of the diff and `outside` is not, for all this view can prove. `gone`
   * text may be addressed. `unknown` has to wait for the diff to load.
   */
  readonly status: "placed" | "outside" | "gone" | "unknown";
  /** The comment as it reads now: the same object unless something about it changed. */
  readonly comment: ReviewCommentContext;
  readonly fileKey?: string;
  readonly range?: SelectedLineRange;
}

const lineOnSide = (line: DiffReviewLine | undefined, side: SelectionSide) =>
  side === "deletions" ? line?.oldLineNumber : line?.newLineNumber;

/** The selection over the current lines, dragged the same way and on the same sides as before. */
function moveReviewSelection(
  selection: ReviewCommentSelection | undefined,
  previous: ReadonlyArray<DiffReviewLine>,
  [first, last]: readonly [DiffReviewLine, DiffReviewLine],
): ReviewCommentSelection {
  const upward =
    selection !== undefined &&
    lineOnSide(previous[0], selection.side) !== selection.start &&
    lineOnSide(previous.at(-1), selection.side) === selection.start;
  const point = (line: DiffReviewLine, side: SelectionSide | undefined) => {
    const lineNumber = side && lineOnSide(line, side);
    return side && lineNumber ? { lineNumber, side } : getDiffReviewSelectionPoint(line)!;
  };
  const start = point(upward ? last : first, selection?.side);
  const end = point(upward ? first : last, selection?.endSide);
  return { start: start.lineNumber, side: start.side, end: end.lineNumber, endSide: end.side };
}

/**
 * Whether the selection crossed lines the patch hid. An excerpt's lines are numbered as if they
 * were adjacent, so the numbers after a gap are not the ones that were selected.
 */
function selectionSpansGap(
  selection: ReviewCommentSelection | undefined,
  lines: ReadonlyArray<DiffReviewLine>,
): boolean {
  if (!selection) return false;
  const { start, side, end, endSide } = selection;
  const joins = (from: DiffReviewLine | undefined, to: DiffReviewLine | undefined) =>
    lineOnSide(from, side) === start && lineOnSide(to, endSide) === end;
  return !joins(lines[0], lines.at(-1)) && !joins(lines.at(-1), lines[0]);
}

function withoutPossiblyAddressed(comment: ReviewCommentContext): ReviewCommentContext {
  if (!comment.possiblyAddressed) return comment;
  const { possiblyAddressed: _, ...rest } = comment;
  return rest;
}

function placeReviewComment(
  comment: ReviewCommentContext,
  lines: ReadonlyArray<DiffReviewLine>,
  file: ReviewCommentViewFile,
  rows: ReadonlyArray<DiffReviewLine>,
  view: ReviewCommentView,
): ReviewCommentPlacement {
  const { fileDiff, fileKey } = file;
  const { anchor, selection } = comment;
  const spansGap = selectionSpansGap(selection, lines);
  const isAt = (line: DiffReviewLine | undefined, lineNumber: number, side: SelectionSide) =>
    rows.some((row) => lineOnSide(row, side) === lineNumber && row.content === line?.content);
  if (
    spansGap &&
    selection &&
    (isAt(lines[0], selection.start, selection.side)
      ? isAt(lines.at(-1), selection.end, selection.endSide)
      : isAt(lines.at(-1), selection.start, selection.side) &&
        isAt(lines[0], selection.end, selection.endSide))
  ) {
    return {
      status: "placed",
      comment: withoutPossiblyAddressed(comment),
      fileKey,
      range: selection,
    };
  }
  const current = reviewCommentAnchor(fileDiff, view);
  const placement = placeReviewLines({
    lines,
    fileDiff,
    rows,
    complete: file.state === "loaded" && view.state === "loaded",
    spansGap,
    baseMoved:
      anchor !== undefined &&
      (anchor.comparison !== view.comparison ||
        anchor.basePath !== current.basePath ||
        (anchor.baseObjectId !== undefined &&
          current.baseObjectId !== undefined &&
          anchor.baseObjectId !== current.baseObjectId)),
  });
  if (placement.status !== "found") return { status: placement.status, comment };

  const range = moveReviewSelection(selection, lines, placement.ends);
  const startIndex = findDiffReviewLineIndex(fileDiff, range.start, range.side);
  const endIndex = findDiffReviewLineIndex(fileDiff, range.end, range.endSide);
  const shown = startIndex >= 0 && endIndex >= 0;
  const moved: ReviewCommentContext = {
    ...withoutPossiblyAddressed(comment),
    filePath: resolveFileDiffPath(fileDiff),
    ...(shown
      ? { startIndex: Math.min(startIndex, endIndex), endIndex: Math.max(startIndex, endIndex) }
      : {}),
    ...describeDiffReviewLines(placement.lines),
    selection: range,
    anchor: current,
  };
  return {
    status: endIndex >= 0 ? "placed" : "outside",
    comment: Equal.equals(moved, comment) ? comment : moved,
    fileKey,
    range,
  };
}

/**
 * Finds where each of the section's comments belongs in the diff as it is now. A comment follows
 * its text and its file, and is flagged once the diff proves the text is gone.
 */
export function anchorReviewComments(
  comments: ReadonlyArray<ReviewCommentContext>,
  view: ReviewCommentView,
): ReadonlyArray<ReviewCommentPlacement> {
  const rowsByFile = new Map<string, ReadonlyArray<DiffReviewLine>>();
  const rowsOf = ({ fileDiff, fileKey }: ReviewCommentViewFile) => {
    const rows = rowsByFile.get(fileKey) ?? buildDiffReviewLines(fileDiff, !fileDiff.isPartial);
    rowsByFile.set(fileKey, rows);
    return rows;
  };

  const anchorComment = (comment: ReviewCommentContext): ReviewCommentPlacement => {
    const { anchor } = comment;
    if (anchor && anchor.repository !== view.repository) return { status: "unknown", comment };
    const lines = parseReviewExcerpt(comment.diff);
    let missed: ReviewCommentPlacement | undefined;
    let state = view.state;
    for (const file of reviewCommentFiles(view.files, comment)) {
      if (file.state === "loading") return { status: "unknown", comment };
      if (file.state === "partial") state = "partial";
      if (!lines) {
        const range = restoreDiffReviewCommentRange(file.fileDiff, comment);
        return range
          ? { status: "placed", comment, fileKey: file.fileKey, range }
          : { status: "outside", comment };
      }
      const placement = placeReviewComment(comment, lines, file, rowsOf(file), view);
      if (placement.range) return placement;
      if (missed?.status !== "outside") missed = placement;
    }
    if (state === "loading") return { status: "unknown", comment };
    if (
      state === "partial" ||
      missed?.status === "outside" ||
      (anchor && anchor.comparison !== view.comparison) ||
      // A file without changes has all its unchanged lines, just not in the diff.
      (!missed && lines?.every((line) => line.change === "context"))
    ) {
      return { status: "outside", comment };
    }
    return {
      status: "gone",
      comment: comment.possiblyAddressed ? comment : { ...comment, possiblyAddressed: true },
    };
  };

  return comments.flatMap((comment) =>
    comment.sectionId === view.sectionId && (comment.fenceLanguage ?? "diff") === "diff"
      ? [anchorComment(comment)]
      : [],
  );
}

export function buildReviewCommentRenderablePatch(comment: ReviewCommentContext): string {
  if ((comment.fenceLanguage ?? "diff") !== "diff") {
    return "";
  }
  if (comment.diff.trim().length === 0) {
    return "";
  }
  const diff = comment.diff.trimStart().replace(/\n+$/, "");
  if (diff.startsWith("diff --git ")) {
    return diff;
  }

  const normalizedPath = comment.filePath.replaceAll("\\", "/");
  return [
    `diff --git a/${normalizedPath} b/${normalizedPath}`,
    `--- a/${normalizedPath}`,
    `+++ b/${normalizedPath}`,
    diff,
  ].join("\n");
}
