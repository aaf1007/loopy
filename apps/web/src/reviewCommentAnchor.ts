import type { FileDiffMetadata } from "@pierre/diffs";

import { resolveFileDiffPath, resolveFileDiffPreviousPath } from "./lib/diffRendering";

export interface DiffReviewLine {
  readonly change: "context" | "add" | "delete";
  readonly oldLineNumber: number | null;
  readonly newLineNumber: number | null;
  readonly content: string;
}

/** What a comment's lines were anchored to when a diff last showed them. */
export interface ReviewCommentAnchor {
  /** The file's path before the change, or null for a file the change adds. */
  readonly basePath: string | null;
  readonly baseObjectId?: string | undefined;
  readonly repository: string | null;
  readonly comparison: string;
}

function reviewFileBasePath(fileDiff: FileDiffMetadata): string | null {
  return fileDiff.type === "new" ? null : resolveFileDiffPreviousPath(fileDiff);
}

export function reviewCommentAnchor(
  fileDiff: FileDiffMetadata,
  view: Pick<ReviewCommentAnchor, "repository" | "comparison">,
): ReviewCommentAnchor {
  return {
    basePath: reviewFileBasePath(fileDiff),
    ...(fileDiff.prevObjectId ? { baseObjectId: fileDiff.prevObjectId } : {}),
    repository: view.repository,
    comparison: view.comparison,
  };
}

/**
 * The files that can hold a comment, best first. The base path decides, so a comment follows its
 * file through renames and one on a new file at a renamed path stays there. A comment saved
 * without an anchor may be on either file, so its text decides between them.
 */
export function reviewCommentFiles<F extends { readonly fileDiff: FileDiffMetadata }>(
  files: ReadonlyArray<F>,
  comment: { readonly filePath: string; readonly anchor?: ReviewCommentAnchor | undefined },
): ReadonlyArray<F> {
  const basePath = comment.anchor ? comment.anchor.basePath : comment.filePath;
  const isAtPath = ({ fileDiff }: F) => resolveFileDiffPath(fileDiff) === comment.filePath;
  const sameBase = files.filter(
    (file) =>
      reviewFileBasePath(file.fileDiff) === basePath && (basePath !== null || isAtPath(file)),
  );
  const byBase = sameBase.find(isAtPath) ?? sameBase[0];
  const byPath = files.find(isAtPath);
  if (!byBase) return byPath ? [byPath] : [];
  return comment.anchor || !byPath || byPath === byBase ? [byBase] : [byBase, byPath];
}

/** The commented lines as stored in an excerpt, or null when it was cut short for sending. */
export function parseReviewExcerpt(excerpt: string): ReadonlyArray<DiffReviewLine> | null {
  const [header = "", ...body] = excerpt.split("\n");
  const range = /^@@ -(\d+),(\d+) \+(\d+),(\d+) @@$/u.exec(header);
  if (!range || body.length === 0) return null;
  const [oldStart, oldCount, newStart, newCount] = range.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
  ];
  let oldLineNumber = oldStart;
  let newLineNumber = newStart;
  const lines: DiffReviewLine[] = [];
  for (const line of body) {
    const change = line[0] === "-" ? "delete" : line[0] === "+" ? "add" : "context";
    if (change === "context" && line[0] !== " ") return null;
    lines.push({
      change,
      oldLineNumber: change === "add" ? null : oldLineNumber,
      newLineNumber: change === "delete" ? null : newLineNumber,
      content: line.slice(1),
    });
    if (change !== "add") oldLineNumber += 1;
    if (change !== "delete") newLineNumber += 1;
  }
  return oldLineNumber - oldStart === oldCount && newLineNumber - newStart === newCount
    ? lines
    : null;
}

type LineNumberKey = "oldLineNumber" | "newLineNumber";

/** Candidate start lines, nearest the old one first; the earlier line wins a tie. */
function byDistance(starts: ReadonlyArray<number>, oldStart: number): ReadonlyArray<number> {
  return starts.toSorted(
    (left, right) => Math.abs(left - oldStart) - Math.abs(right - oldStart) || left - right,
  );
}

/** The nearest copy of `lines` in rows that follow each other in the patch, over hidden lines too. */
function findNearestRows(
  lines: ReadonlyArray<DiffReviewLine>,
  rows: ReadonlyArray<DiffReviewLine>,
  key: LineNumberKey,
): ReadonlyArray<DiffReviewLine> | null {
  const copies = rows.flatMap((row, start) =>
    lines.every((line, offset) => rows[start + offset]?.content === line.content)
      ? [[row[key]!, start] as const]
      : [],
  );
  const startByLine = new Map(copies);
  const [nearest] = byDistance([...startByLine.keys()], lines[0]![key]!);
  if (nearest === undefined) return null;
  const start = startByLine.get(nearest)!;
  return rows.slice(start, start + lines.length);
}

/**
 * The nearest copy of `lines` in adjacent lines of the new file. `hiddenLineNumber` places the
 * unchanged lines that the patch leaves out, which compete with the copies it does show.
 */
function findNearestRun(
  lines: ReadonlyArray<DiffReviewLine>,
  rows: ReadonlyArray<DiffReviewLine>,
  hiddenLineNumber: (line: DiffReviewLine) => number | null,
): ReadonlyArray<DiffReviewLine> | null {
  const first = lines[0]!;
  const rowByLine = new Map(rows.map((row) => [row.newLineNumber!, row]));
  const starts = rows.flatMap((row) => (row.content === first.content ? [row.newLineNumber!] : []));
  const hiddenStart = hiddenLineNumber(first);
  if (hiddenStart !== null) starts.push(hiddenStart);
  for (const start of byDistance(starts, first.newLineNumber!)) {
    const run: DiffReviewLine[] = [];
    for (const line of lines) {
      const newLineNumber = start + run.length;
      const row = rowByLine.get(newLineNumber);
      if (row ? row.content !== line.content : hiddenLineNumber(line) !== newLineNumber) break;
      run.push(row ?? { ...line, newLineNumber });
    }
    if (run.length === lines.length) return run;
  }
  return null;
}

/** Where a line outside every hunk sits in the new file. */
function shiftedLineNumber(fileDiff: FileDiffMetadata, oldLineNumber: number): number {
  let shift = 0;
  for (const hunk of fileDiff.hunks) {
    // A side without lines names the line before the hunk.
    const oldEnd = hunk.deletionStart + (hunk.deletionCount || 1);
    if (oldLineNumber < oldEnd) break;
    shift = hunk.additionStart + (hunk.additionCount || 1) - oldEnd;
  }
  return oldLineNumber + shift;
}

export type ReviewLinePlacement =
  | {
      readonly status: "found";
      /** The excerpt with its current numbers and markers. */
      readonly lines: ReadonlyArray<DiffReviewLine>;
      /** The first and last excerpt lines that were found. */
      readonly ends: readonly [DiffReviewLine, DiffReviewLine];
    }
  /** Nothing here proves the lines are gone, only that this diff does not show them. */
  | { readonly status: "outside" }
  | { readonly status: "gone" };

/** Finds commented lines in the rows of a file's current diff by their text. */
export function placeReviewLines(input: {
  readonly lines: ReadonlyArray<DiffReviewLine>;
  readonly fileDiff: FileDiffMetadata;
  readonly rows: ReadonlyArray<DiffReviewLine>;
  /** Nothing was cut from the patch, so its hunks say where the lines it leaves out are now. */
  readonly complete: boolean;
  /** The base is not the one the comment was made on, so its old numbers mean nothing here. */
  readonly baseMoved: boolean;
  /** The selection crossed hidden lines, so its lines are not adjacent in the file. */
  readonly spansGap: boolean;
}): ReviewLinePlacement {
  const { lines, fileDiff, rows, complete, baseMoved, spansGap } = input;
  const kept = lines.filter((line) => line.change !== "delete");
  const removed = lines.filter((line) => line.change === "delete");
  const removedRows = rows.filter((row) => row.change === "delete");
  const keptRows = rows.filter((row) => row.change !== "delete");
  const shownOldLines = new Set(rows.map((row) => row.oldLineNumber));
  // A truncated patch may hide a nearer copy of the same text, such as a closing brace.
  if (
    fileDiff.isPartial &&
    !complete &&
    kept.some((line) => line.change === "context" && !shownOldLines.has(line.oldLineNumber))
  ) {
    return { status: "outside" };
  }
  const hiddenLineNumber = (line: DiffReviewLine) =>
    fileDiff.isPartial &&
    complete &&
    !baseMoved &&
    line.change === "context" &&
    !shownOldLines.has(line.oldLineNumber)
      ? shiftedLineNumber(fileDiff, line.oldLineNumber!)
      : null;

  const foundRemoved =
    removed.length > 0 ? findNearestRows(removed, removedRows, "oldLineNumber") : [];
  const foundKept =
    kept.length === 0
      ? []
      : spansGap
        ? findNearestRows(kept, keptRows, "newLineNumber")
        : findNearestRun(kept, keptRows, hiddenLineNumber);
  if (!foundKept || !foundRemoved || lines.length === 0) {
    return spansGap || (fileDiff.isPartial && baseMoved)
      ? { status: "outside" }
      : { status: "gone" };
  }
  let keptIndex = 0;
  let removedIndex = 0;
  const current = lines.map((line) =>
    line.change === "delete" ? foundRemoved[removedIndex++]! : foundKept[keptIndex++]!,
  );
  return {
    status: "found",
    lines: current,
    ends: [current[0]!, current.at(-1)!],
  };
}
