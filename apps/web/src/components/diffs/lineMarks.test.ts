import { parseDiffFromFile, parsePatchFiles } from "@pierre/diffs";
import { describe, expect, it } from "vite-plus/test";

import { carryLineMarks, diffLineMarks, type LineMarks } from "./lineMarks";

const text = (...lines: string[]) => lines.map((line) => `${line}\n`).join("");
const plain = (marks: LineMarks) => Object.fromEntries(marks);
const marked = (marks: Record<number, "added" | "modified" | "removed">): LineMarks =>
  new Map(Object.entries(marks).map(([line, mark]) => [Number(line), mark]));

describe("diffLineMarks", () => {
  const numbered = Array.from({ length: 30 }, (_, index) => `line${index + 1}`);

  it.each([
    {
      change: "a deleted first line and a distant insertion",
      hunks:
        "@@ -1,4 +1,3 @@\n-line1\n line2\n line3\n line4\n@@ -25,2 +24,3 @@\n line25\n+new\n line26\n",
      after: text(...numbered.slice(1, 25), "new", ...numbered.slice(25)),
      marks: { 1: "removed", 25: "added" },
    },
    {
      change: "a deletion shown without context",
      hunks: "@@ -5,2 +4,0 @@\n-line5\n-line6\n@@ -20 +18 @@\n-line20\n+changed\n",
      after: text(
        ...numbered.slice(0, 4),
        ...numbered.slice(6, 19),
        "changed",
        ...numbered.slice(20),
      ),
      marks: { 4: "removed", 18: "modified" },
    },
    {
      change: "an emptied file",
      hunks: `@@ -1,30 +0,0 @@\n${numbered.map((line) => `-${line}\n`).join("")}`,
      after: "",
      marks: { 1: "removed" },
    },
  ])("gives $change the same marks from a patch and from both files", ({ hunks, after, marks }) => {
    const patch = parsePatchFiles(`diff --git a/f.txt b/f.txt\n--- a/f.txt\n+++ b/f.txt\n${hunks}`);
    const files = parseDiffFromFile(
      { name: "f.txt", contents: text(...numbered) },
      { name: "f.txt", contents: after },
    );
    expect(plain(diffLineMarks(patch[0]!.files[0]!))).toEqual(marks);
    expect(plain(diffLineMarks(files))).toEqual(marks);
  });
});

describe("carryLineMarks", () => {
  // "a" is unchanged since HEAD, "B" replaced a line, "c" sits above a deletion, "new" was added.
  const before = text("a", "B", "c", "new", "z");
  const marks = marked({ 2: "modified", 3: "removed", 4: "added" });

  it.each([
    ["no edit", before, { 2: "modified", 3: "removed", 4: "added" }],
    [
      "a line inserted above",
      text("a", "x", "B", "c", "new", "z"),
      { 2: "added", 3: "modified", 4: "removed", 5: "added" },
    ],
    [
      "a line appended at the end",
      text("a", "B", "c", "new", "z", "end"),
      { 2: "modified", 3: "removed", 4: "added", 6: "added" },
    ],
    [
      "an unchanged line edited",
      text("a!", "B", "c", "new", "z"),
      { 1: "modified", 2: "modified", 3: "removed", 4: "added" },
    ],
    [
      "an added line edited",
      text("a", "B", "c", "new!", "z"),
      { 2: "modified", 3: "removed", 4: "added" },
    ],
    ["an added line deleted", text("a", "B", "c", "z"), { 2: "modified", 3: "removed" }],
    [
      "an unchanged last line deleted",
      text("a", "B", "c", "new"),
      { 2: "modified", 3: "removed", 4: "added" },
    ],
    [
      "an unchanged first line deleted",
      text("B", "c", "new", "z"),
      { 1: "modified", 2: "removed", 3: "added" },
    ],
    ["everything deleted", "", { 1: "removed" }],
  ])("follows %s", (_edit, after, expected) => {
    expect(plain(carryLineMarks(marks, before, after))).toEqual(expected);
  });

  it("marks a deletion between unmarked lines", () => {
    expect(plain(carryLineMarks(new Map(), text("a", "b", "c"), text("a", "c")))).toEqual({
      1: "removed",
    });
  });
});
