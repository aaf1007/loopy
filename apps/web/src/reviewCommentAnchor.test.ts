import { parseDiffFromFile, type FileDiffMetadata, type SelectedLineRange } from "@pierre/diffs";
import { parsePatchFiles } from "@pierre/diffs/utils/parsePatchFiles";
import { describe, expect, it } from "vite-plus/test";

import {
  anchorReviewComments,
  buildDiffReviewComment,
  type ReviewCommentContext,
  type ReviewCommentView,
} from "./reviewCommentContext";

const numbered = (count: number, name = "line") =>
  Array.from({ length: count }, (_, index) => `${name} ${index + 1}`);
const contents = (lines: ReadonlyArray<string>) => lines.map((line) => `${line}\n`).join("");

/** The hunks-only patch `git diff` prints for these two versions of a file. */
function gitDiff(input: {
  path: string;
  from?: string;
  before: ReadonlyArray<string> | null;
  after: ReadonlyArray<string> | null;
  blob?: string;
}): FileDiffMetadata {
  const { path, from = path, before, after } = input;
  const full = parseDiffFromFile(
    { name: from, contents: contents(before ?? []) },
    { name: path, contents: contents(after ?? []) },
    { context: 3 },
  );
  const patch = [
    `diff --git a/${from} b/${path}`,
    ...(before === null ? ["new file mode 100644"] : []),
    ...(after === null ? ["deleted file mode 100644"] : []),
    ...(from === path ? [] : ["similarity index 90%", `rename from ${from}`, `rename to ${path}`]),
    ...(input.blob ? [`index ${input.blob}..fffffff 100644`] : []),
    `--- ${before === null ? "/dev/null" : `a/${from}`}`,
    `+++ ${after === null ? "/dev/null" : `b/${path}`}`,
    ...full.hunks.flatMap((hunk) => [
      `@@ -${hunk.deletionStart},${hunk.deletionCount} +${hunk.additionStart},${hunk.additionCount} @@`,
      ...hunk.hunkContent.flatMap((content) =>
        content.type === "context"
          ? full.additionLines
              .slice(content.additionLineIndex, content.additionLineIndex + content.lines)
              .map((line) => ` ${line.trimEnd()}`)
          : [
              ...full.deletionLines
                .slice(content.deletionLineIndex, content.deletionLineIndex + content.deletions)
                .map((line) => `-${line.trimEnd()}`),
              ...full.additionLines
                .slice(content.additionLineIndex, content.additionLineIndex + content.additions)
                .map((line) => `+${line.trimEnd()}`),
            ],
      ),
    ]),
  ].join("\n");
  return parsePatchFiles(`${patch}\n`)[0]!.files[0]!;
}

const comparison = { repository: null, comparison: "main" };

function view(
  files: ReadonlyArray<FileDiffMetadata>,
  overrides: Partial<ReviewCommentView> = {},
): ReviewCommentView {
  return {
    ...comparison,
    sectionId: "unstaged",
    files: files.map((fileDiff, index) => ({
      fileDiff,
      fileKey: `${index}`,
      state: "loaded" as const,
    })),
    state: "loaded",
    ...overrides,
  };
}

function commentOn(
  fileDiff: FileDiffMetadata,
  range: SelectedLineRange,
  at: typeof comparison = comparison,
): ReviewCommentContext {
  const comment = buildDiffReviewComment({
    id: "comment",
    sectionId: "unstaged",
    sectionTitle: "Uncommitted",
    filePath: fileDiff.name,
    fileDiff,
    range,
    text: "Why?",
    ...at,
  });
  if (!comment) throw new Error("The comment was refused");
  return comment;
}

const added = (start: number, end = start): SelectedLineRange => ({
  start,
  end,
  side: "additions",
  endSide: "additions",
});
const removed = (start: number, end = start): SelectedLineRange => ({
  start,
  end,
  side: "deletions",
  endSide: "deletions",
});

function anchor(comment: ReviewCommentContext, next: ReviewCommentView) {
  const [placement] = anchorReviewComments([comment], next);
  // A second pass over the same diff must settle, or writing the result back would loop.
  expect(anchorReviewComments([placement!.comment], next)[0]!.comment).toBe(placement!.comment);
  return placement!;
}

/** `line 1` to `line 20`, with `added` put in after the given line. */
const base = numbered(20);
const withAfter = (line: number, ...inserted: string[]) => [
  ...base.slice(0, line),
  ...inserted,
  ...base.slice(line),
];

describe("anchoring unsent review comments", () => {
  const path = "src/app.ts";
  const first = gitDiff({ path, before: base, after: withAfter(10, "count", "x", "net") });

  it("follows its text when lines are inserted above it", () => {
    const comment = commentOn(first, added(13));
    const next = gitDiff({
      path,
      before: base,
      after: withAfter(10, "one", "two", "count", "x", "net"),
    });
    const placement = anchor(comment, view([next]));
    expect(placement).toMatchObject({ status: "placed", range: added(15) });
    // What the composer chip and the agent read moves too.
    expect(placement.comment).toMatchObject({
      rangeLabel: "+15",
      diff: "@@ -0,0 +15,1 @@\n+net",
      selection: added(15),
      text: "Why?",
    });
    expect(placement.comment.startIndex).toBeGreaterThan(comment.startIndex);
  });

  it("returns the same record while nothing moved", () => {
    const comment = commentOn(first, added(11, 13));
    expect(anchor(comment, view([first])).comment).toBe(comment);
  });

  it("keeps the direction and both sides of a selection that moves", () => {
    const upward = commentOn(first, added(13, 11));
    const lower = gitDiff({ path, before: base, after: withAfter(10, "n", "count", "x", "net") });
    expect(anchor(upward, view([lower]))).toMatchObject({ range: added(14, 12) });

    const replaced = (...lines: string[]) =>
      gitDiff({ path, before: base, after: [...base.slice(0, 9), ...lines, ...base.slice(10)] });
    const both = commentOn(replaced("TEN"), {
      start: 10,
      side: "deletions",
      end: 10,
      endSide: "additions",
    });
    // The insertion lands between the removed line and its replacement.
    const placement = anchor(both, view([replaced("inserted", "TEN")]));
    expect(placement).toMatchObject({
      status: "placed",
      range: { start: 10, side: "deletions", end: 11, endSide: "additions" },
    });
    expect(placement.comment.diff).toBe("@@ -10,1 +11,1 @@\n-line 10\n+TEN");
  });

  it("follows a removed line on the old side, and flags it once the removal is undone", () => {
    const without = (line: number) => base.filter((text) => text !== `line ${line}`);
    const comment = commentOn(gitDiff({ path, before: base, after: without(10) }), removed(10));
    const shifted = gitDiff({
      path,
      before: ["new base line", ...base],
      after: ["new base line", ...without(10)],
    });
    expect(anchor(comment, view([shifted]))).toMatchObject({
      status: "placed",
      range: removed(11),
    });
    const undone = gitDiff({ path, before: base, after: withAfter(10, "unrelated") });
    expect(anchor(comment, view([undone])).status).toBe("gone");

    const deletion = gitDiff({ path, before: base, after: without(10) });
    const mixed = commentOn(deletion, {
      start: 10,
      side: "deletions",
      end: 10,
      endSide: "additions",
    });
    const restored = gitDiff({ path, before: base, after: withAfter(15, "unrelated") });
    const flagged = anchor(mixed, view([restored]));
    expect(flagged).toMatchObject({
      status: "gone",
      comment: { ...mixed, possiblyAddressed: true },
    });
    expect(anchor(flagged.comment, view([deletion])).comment).toEqual(mixed);
  });

  it.each([
    {
      name: "the added lines are deleted",
      range: added(13),
      next: [gitDiff({ path, before: base, after: withAfter(10, "count", "x") })],
    },
    {
      name: "an unchanged line is deleted",
      range: added(10),
      next: [gitDiff({ path, before: base, after: base.filter((text) => text !== "line 10") })],
    },
    {
      name: "only part of the selected text is left",
      range: added(11, 13),
      next: [gitDiff({ path, before: base, after: withAfter(10, "count", "net") })],
    },
    {
      name: "the file is deleted",
      range: added(13),
      next: [gitDiff({ path, before: base, after: null })],
    },
    { name: "the file has no changes left", range: added(13), next: [] },
    {
      name: "git does not detect the rename",
      range: added(13),
      next: [
        gitDiff({ path, before: base, after: null }),
        gitDiff({ path: "src/new.ts", before: null, after: withAfter(10, "count", "x", "net") }),
      ],
    },
  ])("is possibly addressed when $name, and clears when the text is back", ({ range, next }) => {
    const comment = commentOn(first, range);
    const lost = anchor(comment, view(next));
    expect(lost).toMatchObject({ status: "gone", comment: { possiblyAddressed: true } });
    // The original excerpt still says what the comment was about.
    expect(lost.comment.diff).toBe(comment.diff);
    const back = anchor(lost.comment, view([first]));
    expect(back).toMatchObject({ status: "placed", range });
    expect(back.comment).toEqual(comment);
  });

  it("picks the nearest copy, and the earlier one on a tie", () => {
    const at = (...lines: number[]) =>
      gitDiff({
        path,
        before: null,
        after: numbered(20).map((text, index) => (lines.includes(index + 1) ? "copy" : text)),
      });
    const comment = commentOn(at(10), added(10));
    const lineIn = (...lines: number[]) => anchor(comment, view([at(...lines)])).range?.start;
    expect(lineIn(2, 13)).toBe(13);
    expect(lineIn(7, 13)).toBe(7);
    expect(lineIn(8, 10, 11)).toBe(10);
  });

  it("does not join lines across the gap between two hunks", () => {
    const long = numbered(60);
    const comment = commentOn(
      gitDiff({
        path,
        before: long,
        after: [...long.slice(0, 20), "line 10", "line 38", ...long.slice(20)],
      }),
      added(21, 22),
    );
    // "line 10" now ends one hunk and "line 38" starts the next.
    const next = gitDiff({
      path,
      before: long,
      after: [...long.slice(0, 7), "a", ...long.slice(7, 40), "b", ...long.slice(40)],
    });
    expect(anchor(comment, view([next])).status).toBe("gone");
  });

  it("never flags a selection that crossed hidden lines", () => {
    const long = numbered(60);
    const edited = (...top: string[]) => [
      ...long.slice(0, 7),
      ...top,
      ...long.slice(7, 40),
      "b",
      ...long.slice(40),
    ];
    const comment = commentOn(gitDiff({ path, before: long, after: edited("a") }), added(9, 42));
    const loaded = parseDiffFromFile(
      { name: path, contents: contents(long) },
      { name: path, contents: contents(edited("a")) },
    );
    expect(anchor(comment, view([loaded]))).toMatchObject({ status: "placed", comment });
    const lower = gitDiff({ path, before: long, after: edited("a", "c") });
    expect(anchor(comment, view([lower]))).toMatchObject({ range: added(10, 43) });
    const cut = gitDiff({ path, before: long, after: [...long.slice(0, 7), ...long.slice(20)] });
    expect(anchor(comment, view([cut])).status).toBe("outside");

    const replaced = long.flatMap((text, index) =>
      index === 7 ? ["a", text] : index === 40 ? [] : [text],
    );
    const bothSides = gitDiff({ path, before: long, after: replaced });
    for (const range of [
      { start: 8, side: "additions", end: 41, endSide: "deletions" },
      { start: 41, side: "deletions", end: 8, endSide: "additions" },
    ] as const) {
      const crossing = commentOn(bothSides, range);
      expect(anchor(crossing, view([bothSides]))).toMatchObject({ status: "placed", range });
      expect(anchor(crossing, view([cut])).status).toBe("outside");
    }
  });
});

describe("following files", () => {
  const before = numbered(12);
  const after = [...before.slice(0, 6), "net", ...before.slice(6)];
  const moved = [...before.slice(0, 6), "above", "net", ...before.slice(6)];
  const old = gitDiff({ path: "old.ts", before, after });
  const fresh = (path: string, ...extra: string[]) =>
    gitDiff({ path, before: null, after: [...extra, "net", "end"] });
  const rename = (path: string, lines = moved) =>
    gitDiff({ path, from: "old.ts", before, after: lines });

  it.each([
    { name: "a rename git detects", comment: commentOn(old, added(7)), next: [rename("new.ts")] },
    {
      name: "a detected rename over a new file at the old path",
      comment: commentOn(old, added(7)),
      next: [rename("new.ts"), fresh("old.ts")],
    },
    {
      name: "a second rename",
      comment: commentOn(rename("middle.ts", after), added(7)),
      next: [fresh("middle.ts"), rename("new.ts")],
    },
    {
      name: "a rename for a draft saved before anchors existed",
      comment: { ...commentOn(old, added(7)), anchor: undefined },
      next: [rename("new.ts"), fresh("old.ts")],
    },
  ])("follows $name", ({ comment, next }) => {
    const placement = anchor(comment, view(next));
    expect(placement).toMatchObject({ status: "placed", range: added(8) });
    expect(placement.comment.filePath).toBe("new.ts");
    expect(next[Number(placement.fileKey)]!.name).toBe("new.ts");
  });

  it("keeps a comment on a new file at a renamed path, also after a second rename", () => {
    const comment = commentOn(fresh("old.ts"), added(1));
    for (const renamed of ["new.ts", "newer.ts"]) {
      const placement = anchor(comment, view([rename(renamed), fresh("old.ts", "above")]));
      expect(placement).toMatchObject({ fileKey: "1", range: added(2) });
      expect(placement.comment.filePath).toBe("old.ts");
    }
    expect(anchor(comment, view([rename("new.ts")])).status).toBe("gone");
  });

  it("stays with a rename that is then committed", () => {
    const comment = anchor(commentOn(old, added(7)), view([rename("new.ts")])).comment;
    // The committed file is the base now, so git reports a plain change.
    const committed = gitDiff({
      path: "new.ts",
      before: moved,
      after: ["top", ...moved],
      blob: "bbbbbbb",
    });
    const placement = anchor(comment, view([committed]));
    expect(placement).toMatchObject({ status: "outside" });
    const near = gitDiff({ path: "new.ts", before: moved, after: ["top", ...moved.slice(5)] });
    expect(anchor(comment, view([near]))).toMatchObject({ status: "placed", range: added(4) });
  });
});

describe("absence that proves nothing", () => {
  const path = "src/app.ts";
  const long = numbered(60);
  const change = (line: number, ...inserted: string[]) =>
    gitDiff({
      path,
      before: long,
      after: [...long.slice(0, line), ...inserted, ...long.slice(line)],
    });
  const comment = commentOn(change(10, "net"), added(11));
  const gone = change(40, "elsewhere");

  it.each([
    { name: "the file list is still loading", next: view([], { state: "loading" }) },
    {
      name: "the file is still loading",
      next: view([], {
        files: [{ fileDiff: { ...gone, hunks: [] }, fileKey: "0", state: "loading" }],
      }),
    },
  ])("says nothing while $name", ({ next }) => {
    expect(anchor(comment, next)).toMatchObject({ status: "unknown", comment });
    // A flag from before the refresh stays until the diff can answer.
    const flagged = { ...comment, possiblyAddressed: true };
    expect(anchor(flagged, next).comment).toBe(flagged);
  });

  it.each([
    { name: "another comparison", next: view([gone], { comparison: "dev" }) },
    { name: "another comparison without the file", next: view([], { comparison: "dev" }) },
    { name: "a diff that was cut short", next: view([], { state: "partial" }) },
    {
      name: "a file that was cut short",
      next: view([], { files: [{ fileDiff: gone, fileKey: "0", state: "partial" }] }),
    },
    { name: "text that a commit moved into the base", next: view([gone]), blob: true },
  ])("is outside the diff, not addressed, in $name", ({ next, blob }) => {
    const subject = blob
      ? { ...comment, anchor: { ...comment.anchor!, baseObjectId: "aaaaaaa" } }
      : comment;
    const files = next.files.map((file) => ({
      ...file,
      fileDiff: blob ? { ...file.fileDiff, prevObjectId: "bbbbbbb" } : file.fileDiff,
    }));
    expect(anchor(subject, { ...next, files })).toMatchObject({
      status: "outside",
      comment: subject,
    });
  });

  it.each([
    { name: "file", state: "loaded" as const, file: "partial" as const },
    { name: "whole diff", state: "partial" as const, file: "loaded" as const },
  ])("does not guess where a line went when the $name was cut short", (cut) => {
    // Two lines are added above it, but the patch that says so did not arrive.
    const unchanged = commentOn(change(5, "a", "b"), added(9));
    expect(unchanged.rangeLabel).toBe("9");
    const files = [{ fileDiff: { ...gone, hunks: [] }, fileKey: "0", state: cut.file }];
    const placement = anchor(unchanged, view([], { files, state: cut.state }));
    expect(placement.status).toBe("outside");
    expect(placement.comment).toBe(unchanged);

    const truncated = (fileDiff: FileDiffMetadata) =>
      view([], { state: cut.state, files: [{ fileDiff, fileKey: "0", state: cut.file }] });
    const addedBrace = commentOn(change(10, "}"), added(11));
    expect(anchor(addedBrace, truncated(change(39, "}")))).toEqual({
      status: "outside",
      comment: addedBrace,
    });
    expect(anchor(addedBrace, truncated(change(10, "}"))).status).toBe("placed");
  });

  it("leaves another repository's and another section's comments alone", () => {
    const same = change(12, "net");
    expect(anchor(comment, view([same], { repository: "/other" })).status).toBe("unknown");
    expect(anchorReviewComments([comment], view([same], { sectionId: "branch" }))).toEqual([]);
  });

  it("keeps an unchanged line that the hunks no longer show, at its current number", () => {
    // A closing brace has copies everywhere; the one in the other hunk is not this one.
    const braces = long.map((text, index) => (index === 9 || index === 39 ? "}" : text));
    const patch = (...edits: ReadonlyArray<readonly [number, string]>) =>
      gitDiff({
        path,
        before: braces,
        after: braces.flatMap((text, index) => [
          text,
          ...edits.filter(([line]) => line === index + 1).map(([, inserted]) => inserted),
        ]),
      });
    const brace = commentOn(patch([11, "near"]), added(10));
    const shifted = patch([2, "top"], [41, "far"]);
    const cut = view([], { files: [{ fileDiff: shifted, fileKey: "0", state: "partial" }] });
    expect(anchor(brace, cut)).toEqual({ status: "outside", comment: brace });
    const placement = anchor(brace, view([shifted]));
    expect(placement).toMatchObject({ status: "outside", range: added(11) });
    expect(placement.comment).toMatchObject({ rangeLabel: "11", diff: "@@ -10,1 +11,1 @@\n }" });
    expect(anchor(brace, view([])).status).toBe("outside");
  });
});

it("refuses a comment on lines the file does not have", () => {
  const shorter = gitDiff({ path: "a.ts", before: numbered(6), after: numbered(4) });
  const build = (range: SelectedLineRange) =>
    buildDiffReviewComment({
      id: "comment",
      sectionId: "unstaged",
      sectionTitle: "Uncommitted",
      filePath: "a.ts",
      fileDiff: shorter,
      range,
      text: "Why?",
    });
  // Line 6 exists only before the change.
  expect(build(added(6))).toBeNull();
  expect(build(added(4, 6))).toBeNull();
  expect(build(removed(6))).not.toBeNull();
});
