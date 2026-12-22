import { createTwoFilesPatch } from "diff";
import { describe, expect, it } from "vite-plus/test";

import { getCachedNativeReviewDiffData } from "./nativeReviewDiffAdapter";
import type { ReviewInlineComment } from "./reviewCommentSelection";
import {
  NO_FILE_CONTEXT,
  NO_FILE_CONTEXTS,
  revealReviewContext,
  reviewFileMatchesContents,
  splitReviewFileLines,
  type ReviewFileContext,
} from "./reviewFileContext";
import { buildReviewParsedDiff, type ReviewRenderableFile } from "./reviewModel";

const lines = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => `line ${from + index}`);
const text = (...parts: ReadonlyArray<ReadonlyArray<string>>) => `${parts.flat().join("\n")}\n`;

const OLD = text(lines(1, 600));
// Two lines more than the old file after the first change, and one more again after the second.
const NEW = text(
  lines(1, 149),
  ["added a", "added b"],
  lines(150, 399),
  ["added c"],
  lines(400, 600),
);

function diffFile(oldContents: string, newContents: string, context = 3) {
  const patch = createTwoFilesPatch("a/a.ts", "b/a.ts", oldContents, newContents, "", "", {
    context,
  });
  const parsedDiff = buildReviewParsedDiff(
    patch.replace(/^=+\n/, "diff --git a/a.ts b/a.ts\n"),
    "git:working-tree",
  );
  if (parsedDiff.kind !== "files") throw new Error("Expected a parsed diff");
  return { parsedDiff, file: parsedDiff.files[0]! };
}

function show(
  { parsedDiff, file }: ReturnType<typeof diffFile>,
  context: ReviewFileContext,
  comments: ReadonlyArray<ReviewInlineComment> = [],
) {
  return getCachedNativeReviewDiffData({
    parsedDiff,
    comments,
    fileContexts: new Map([[file.cacheKey, context]]),
  });
}

/** Opens the given gaps in order, one tap each. */
function reveal(
  file: ReviewRenderableFile,
  contents: string,
  taps: ReadonlyArray<string>,
): ReviewFileContext {
  const read: ReviewFileContext = { ...NO_FILE_CONTEXT, lines: splitReviewFileLines(contents) };
  return taps.reduce((context, key) => revealReviewContext(file, context, key), read);
}

const gapTexts = (data: ReturnType<typeof show>) =>
  data.rows.filter((row) => row.kind === "notice").map((row) => row.text);
const hunkIds = (file: ReviewRenderableFile) =>
  file.rows.filter((row) => row.kind === "hunk").map((row) => row.id);

function comment(input: Partial<ReviewInlineComment>): ReviewInlineComment {
  return {
    id: "comment",
    sectionId: "git:working-tree",
    sectionTitle: "Uncommitted",
    filePath: "a.ts",
    startIndex: 0,
    endIndex: 0,
    rangeLabel: "1",
    text: "Note",
    diff: "@@ -1,1 +1,1 @@\n line",
    ...input,
  };
}

const rowAboveComment = (data: ReturnType<typeof show>) =>
  data.rows[data.rows.findIndex((row) => row.kind === "comment") - 1];

describe("hidden lines around changes", () => {
  it("offers them only where a diff's files can be read", () => {
    const diff = diffFile(OLD, NEW);
    expect(gapTexts(getCachedNativeReviewDiffData({ parsedDiff: diff.parsedDiff }))).toEqual([]);
    expect(gapTexts(show(diff, NO_FILE_CONTEXT))).toEqual([
      "Show 100 of 146 unmodified lines",
      "Show 100 of 244 unmodified lines",
      "Show unmodified lines below",
    ]);
  });

  it("offers nothing past the end of the file", () => {
    const changedEnd = diffFile(text(lines(1, 5)), text(lines(1, 3), ["changed"], ["line 5"]));
    expect(gapTexts(show(changedEnd, NO_FILE_CONTEXT))).toEqual([]);
    // Fewer context lines than usual still reach further when git was told to print fewer.
    const narrow = diffFile(OLD, NEW, 1);
    expect(gapTexts(show(narrow, NO_FILE_CONTEXT)).at(-1)).toBe("Show unmodified lines below");
  });

  it("numbers revealed lines on both sides and keeps the rest of the diff in place", () => {
    const diff = diffFile(OLD, NEW);
    const [first, second] = hunkIds(diff.file);
    const before = show(diff, NO_FILE_CONTEXT);
    const data = show(
      diff,
      reveal(diff.file, NEW, [first!, first!, second!, second!, second!, "end", "end"]),
    );
    const shown = data.rows.filter((row) => row.kind === "line");
    const oldLines = OLD.split("\n");
    const newLines = NEW.split("\n");
    for (const row of shown) {
      if (row.oldLineNumber) expect(row.content).toBe(oldLines[row.oldLineNumber - 1]);
      if (row.newLineNumber) expect(row.content).toBe(newLines[row.newLineNumber - 1]);
    }
    const newNumbers = shown.flatMap((row) => row.newLineNumber ?? []);
    expect(newNumbers).toEqual(Array.from({ length: 603 }, (_, index) => index + 1));
    expect(data.rows.filter((row) => row.kind === "hunk" || row.kind === "notice")).toEqual([]);
    // Rows of the diff itself keep their ids, so highlighting and a started selection survive.
    const ids = new Set(data.rows.map((row) => row.id));
    expect(ids.size).toBe(data.rows.length);
    expect(before.rows.filter((row) => row.kind === "line").every((row) => ids.has(row.id))).toBe(
      true,
    );
  });

  it("opens the lines nearest a change first", () => {
    const diff = diffFile(OLD, NEW);
    const [first, second] = hunkIds(diff.file);
    const revealed = (key: string) => {
      const data = show(diff, reveal(diff.file, NEW, [key]));
      return data.rows
        .filter((row) => row.id.includes(":context:") && row.kind === "line")
        .map((row) => row.newLineNumber!);
    };
    const range = (from: number, to: number) =>
      lines(from, to).map((line) => Number(line.slice(5)));
    expect(revealed(first!)).toEqual(range(47, 146));
    expect(revealed(second!)).toEqual([...range(155, 204), ...range(349, 398)]);
    expect(revealed("end")).toEqual(range(406, 505));
    expect(gapTexts(show(diff, reveal(diff.file, NEW, [first!])))[0]).toBe(
      "Show 46 unmodified lines",
    );
  });

  it("leaves the prepared rows of other files alone", () => {
    const patch = ["a.ts", "b.ts"]
      .map((path) =>
        createTwoFilesPatch(`a/${path}`, `b/${path}`, OLD, NEW, "", "", { context: 3 }).replace(
          /^=+\n/,
          `diff --git a/${path} b/${path}\n`,
        ),
      )
      .join("");
    const parsedDiff = buildReviewParsedDiff(patch, "git:working-tree");
    if (parsedDiff.kind !== "files") throw new Error("Expected a parsed diff");
    const [a, b] = parsedDiff.files;
    const before = getCachedNativeReviewDiffData({ parsedDiff, fileContexts: NO_FILE_CONTEXTS });
    const after = getCachedNativeReviewDiffData({
      parsedDiff,
      fileContexts: new Map([[a!.cacheKey, reveal(a!, NEW, ["end"])]]),
    });
    const rowsOf = (data: typeof before, file: ReviewRenderableFile) =>
      data.rows.filter((row) => row.fileId === file.id);
    expect(rowsOf(after, a!).length).toBe(rowsOf(before, a!).length + 100);
    rowsOf(after, b!).forEach((row, index) => expect(row).toBe(rowsOf(before, b!)[index]));
  });
});

describe("comments around revealed lines", () => {
  const diff = diffFile(OLD, NEW);
  const [first, second] = hunkIds(diff.file);
  const opened = reveal(diff.file, NEW, [first!, second!]);

  it.each([
    [
      "below revealed lines",
      comment({
        startIndex: 9,
        endIndex: 9,
        rangeLabel: "+402",
        diff: "@@ -0,0 +402,1 @@\n+added c",
      }),
      { newLineNumber: 402, change: "add" },
    ],
    [
      "on a revealed line",
      comment({
        startIndex: 55,
        endIndex: 60,
        rangeLabel: "100 to 105",
        diff: "@@ -100,2 +100,2 @@\n line 100\n line 105",
      }),
      { newLineNumber: 105, change: "context" },
    ],
  ])("stays %s", (_name, note, line) => {
    expect(rowAboveComment(show(diff, opened, [note]))).toMatchObject(line);
  });

  it("follows a deleted line by its old number", () => {
    const removed = diffFile(NEW, OLD);
    const note = comment({ rangeLabel: "-151", diff: "@@ -151,1 +0,0 @@\n-added b" });
    const data = show(removed, reveal(removed.file, OLD, [hunkIds(removed.file)[0]!]), [note]);
    expect(rowAboveComment(data)).toMatchObject({ change: "delete", oldLineNumber: 151 });
  });

  it("moves to the closest line above once its line is hidden again", () => {
    const note = comment({ startIndex: 200, endIndex: 200, rangeLabel: "300" });
    expect(rowAboveComment(show(diff, NO_FILE_CONTEXT, [note]))).toMatchObject({
      newLineNumber: 154,
    });
  });

  it("falls back to its place in the diff when its label names no line", () => {
    const note = comment({ startIndex: 0, endIndex: 1, rangeLabel: "2 lines" });
    expect(rowAboveComment(show(diff, NO_FILE_CONTEXT, [note]))).toMatchObject({
      newLineNumber: 148,
    });
  });
});

describe("reviewFileMatchesContents", () => {
  const { file } = diffFile(OLD, NEW);

  it("accepts the files the diff was made from, whatever their whitespace", () => {
    expect(reviewFileMatchesContents(file, { oldContents: OLD, newContents: NEW })).toBe(true);
    expect(
      reviewFileMatchesContents(file, {
        oldContents: OLD.replaceAll("\n", "\r\n"),
        newContents: NEW.replaceAll("line", "  line"),
      }),
    ).toBe(true);
  });

  it.each([
    ["a line of the diff changed", NEW.replace("added b", "edited")],
    ["lines moved above the diff", `inserted\n${NEW}`],
    ["the file grew below the diff", `${NEW}inserted\n`],
    ["the file is empty now", ""],
  ])("rejects a file when %s", (_name, newContents) => {
    expect(reviewFileMatchesContents(file, { oldContents: OLD, newContents })).toBe(false);
  });
});
