import type { ReviewDiffFileContentsResult } from "@t3tools/contracts";

import type {
  ReviewRenderableFile,
  ReviewRenderableHunkRow,
  ReviewRenderableLineRow,
  ReviewRenderableRow,
  ReviewSectionItem,
} from "./reviewModel";

const REVEAL_LINE_COUNT = 100;
const GIT_CONTEXT_LINE_COUNT = 3;
const TRAILING_GAP_KEY = "end";

/** Lines shown at the two ends of a gap. */
interface RevealedLines {
  readonly top: number;
  readonly bottom: number;
}

/** What the reader opened of the lines a file's diff leaves out. */
export interface ReviewFileContext {
  /** The file's current lines, once read. */
  readonly lines: ReadonlyArray<string> | null;
  readonly revealed: Readonly<Record<string, RevealedLines>>;
  readonly request: {
    readonly gapKey: string;
    readonly status: "loading" | "unreadable" | "changed";
  } | null;
}

/** By `ReviewRenderableFile.cacheKey`, which changes with the patch, so a new diff starts closed. */
export type ReviewFileContexts = ReadonlyMap<string, ReviewFileContext>;

/** A run of unmodified lines the diff still hides. */
export interface ReviewContextGap {
  readonly kind: "gap";
  readonly key: string;
  readonly file: ReviewRenderableFile;
  /** Null below the last hunk until the file is read. */
  readonly hiddenCount: number | null;
  /** How many lines the next tap reveals. */
  readonly revealCount: number | null;
  readonly status: NonNullable<ReviewFileContext["request"]>["status"] | null;
}

export const NO_FILE_CONTEXT: ReviewFileContext = { lines: null, revealed: {}, request: null };
export const NO_FILE_CONTEXTS: ReviewFileContexts = new Map();

const NONE_REVEALED: RevealedLines = { top: 0, bottom: 0 };

interface HunkLines {
  readonly hunk: ReviewRenderableHunkRow;
  readonly lines: ReadonlyArray<ReviewRenderableLineRow>;
}

function hunksOf(rows: ReadonlyArray<ReviewRenderableRow>): ReadonlyArray<HunkLines> {
  const hunks: { hunk: ReviewRenderableHunkRow; lines: ReviewRenderableLineRow[] }[] = [];
  for (const row of rows) {
    if (row.kind === "hunk") hunks.push({ hunk: row, lines: [] });
    else hunks.at(-1)?.lines.push(row);
  }
  return hunks;
}

function linesThrough({ hunk, lines }: HunkLines): { readonly old: number; readonly new: number } {
  return {
    old: hunk.oldLinesBefore + lines.filter((line) => line.oldLineNumber !== null).length,
    new: hunk.newLinesBefore + lines.filter((line) => line.newLineNumber !== null).length,
  };
}

function leadingContext(lines: ReadonlyArray<ReviewRenderableLineRow>): number {
  const change = lines.findIndex((line) => line.change !== "context");
  return change === -1 ? lines.length : change;
}

/** Git prints less than its usual context after a change only when the file ends there. */
function endsWithFile(file: ReviewRenderableFile, hunks: ReadonlyArray<HunkLines>): boolean {
  if (file.noEOFCRAdditions || file.noEOFCRDeletions) return true;
  const full = hunks.find(({ hunk }) => hunk.hiddenBefore > 0);
  const expected = full ? leadingContext(full.lines) : GIT_CONTEXT_LINE_COUNT;
  const last = hunks.at(-1)!.lines;
  let trailing = 0;
  while (trailing < last.length && last[last.length - 1 - trailing]!.change === "context") {
    trailing += 1;
  }
  return trailing < expected;
}

/** A turn's diff has no files to read, and an excerpt cut mid-file cannot be matched to one. */
export function reviewContextSource(section: ReviewSectionItem | null) {
  return section?.source && (!section.truncated || section.files) ? section.source : null;
}

export function canRevealReviewContext(file: ReviewRenderableFile): boolean {
  return (
    (file.changeType === "change" || file.changeType === "rename-changed") &&
    file.notice === undefined &&
    file.rows.length > 0
  );
}

/** A file's rows with revealed lines put in place and a gap wherever lines are still hidden. */
export function reviewRowsWithContext(
  file: ReviewRenderableFile,
  context: ReviewFileContext,
): ReadonlyArray<ReviewRenderableRow | ReviewContextGap> {
  const hunks = hunksOf(file.rows);
  const rows: (ReviewRenderableRow | ReviewContextGap)[] = [];

  const contextLine = (newIndex: number, oldOffset: number): ReviewRenderableLineRow => ({
    kind: "line",
    id: `${file.id}:context:${newIndex + 1}`,
    change: "context",
    oldLineNumber: newIndex + 1 + oldOffset,
    newLineNumber: newIndex + 1,
    content: context.lines?.[newIndex] ?? "",
    additionTokenIndex: null,
    deletionTokenIndex: null,
    comparison: null,
  });
  /** Returns whether some of the gap is still hidden. */
  const pushGap = (key: string, start: number, count: number | null, oldOffset: number) => {
    const { top, bottom } = context.revealed[key] ?? NONE_REVEALED;
    const hiddenCount = count === null ? null : count - top - bottom;
    for (let index = start; index < start + top; index += 1) {
      rows.push(contextLine(index, oldOffset));
    }
    if (hiddenCount !== 0) {
      rows.push({
        kind: "gap",
        key,
        file,
        hiddenCount,
        revealCount: hiddenCount === null ? null : Math.min(hiddenCount, REVEAL_LINE_COUNT),
        status: context.request?.gapKey === key ? context.request.status : null,
      });
    }
    if (count !== null) {
      for (let index = start + count - bottom; index < start + count; index += 1) {
        rows.push(contextLine(index, oldOffset));
      }
    }
    return hiddenCount !== 0;
  };

  for (const { hunk, lines } of hunks) {
    const followsHiddenLines =
      hunk.hiddenBefore === 0 ||
      pushGap(
        hunk.id,
        hunk.newLinesBefore - hunk.hiddenBefore,
        hunk.hiddenBefore,
        hunk.oldLinesBefore - hunk.newLinesBefore,
      );
    if (followsHiddenLines) rows.push(hunk);
    for (const line of lines) rows.push(line);
  }

  const last = hunks.at(-1);
  if (last && !endsWithFile(file, hunks)) {
    const end = linesThrough(last);
    pushGap(
      TRAILING_GAP_KEY,
      end.new,
      context.lines === null ? null : context.lines.length - end.new,
      end.old - end.new,
    );
  }
  return rows;
}

/** Opens the next lines of a gap, nearest the change first, and both ends between two changes. */
export function revealReviewContext(
  file: ReviewRenderableFile,
  context: ReviewFileContext,
  gapKey: string,
): ReviewFileContext {
  const gap = reviewRowsWithContext(file, context).find(
    (row): row is ReviewContextGap => row.kind === "gap" && row.key === gapKey,
  );
  if (context.lines === null || !gap?.hiddenCount) return context;
  const shown = context.revealed[gapKey] ?? NONE_REVEALED;
  const count = Math.min(gap.hiddenCount, REVEAL_LINE_COUNT);
  const isFirst = file.rows[0]?.id === gapKey;
  const top =
    gapKey === TRAILING_GAP_KEY
      ? count
      : isFirst || gap.hiddenCount <= REVEAL_LINE_COUNT
        ? 0
        : count / 2;
  return {
    ...context,
    revealed: {
      ...context.revealed,
      [gapKey]: { top: shown.top + top, bottom: shown.bottom + count - top },
    },
  };
}

export function splitReviewFileLines(contents: string): ReadonlyArray<string> {
  const lines = contents.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

// Whitespace-insensitive: `git diff -w` prints context lines from only one side.
function isSameLine(patchLine: string, fileLine: string | undefined): boolean {
  return (
    fileLine !== undefined &&
    (patchLine === fileLine || patchLine.replace(/\s/g, "") === fileLine.replace(/\s/g, ""))
  );
}

/**
 * Whether the diff still describes these contents. The hidden lines are placed by the diff's own
 * line numbers, so a file edited since would show the wrong ones.
 */
export function reviewFileMatchesContents(
  file: ReviewRenderableFile,
  contents: ReviewDiffFileContentsResult,
): boolean {
  const last = hunksOf(file.rows).at(-1);
  if (!last) return true;
  const oldLines = splitReviewFileLines(contents.oldContents);
  const newLines = splitReviewFileLines(contents.newContents);
  const end = linesThrough(last);
  return (
    oldLines.length - end.old === newLines.length - end.new &&
    file.rows.every(
      (row) =>
        row.kind === "hunk" ||
        ((row.oldLineNumber === null || isSameLine(row.content, oldLines[row.oldLineNumber - 1])) &&
          (row.newLineNumber === null || isSameLine(row.content, newLines[row.newLineNumber - 1]))),
    )
  );
}
