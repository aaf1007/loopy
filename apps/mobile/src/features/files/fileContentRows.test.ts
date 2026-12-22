import { expect, it } from "vite-plus/test";

import { buildFileContentRows, fileContentExcerpt } from "./fileContentRows";

const excerpt = (lineContent: string, ...matchRanges: Array<{ start: number; end: number }>) =>
  fileContentExcerpt({ lineContent, matchRanges })
    .map(({ text, matched }) => (matched ? `[${text}]` : text))
    .join("");

it("lists matches under their file", () => {
  const match = (path: string, lineNumber: number) => ({
    path,
    lineNumber,
    lineContent: "x",
    matchRanges: [],
  });
  const rows = buildFileContentRows([
    match("src/a/b.ts", 3),
    match("README.md", 1),
    match("src/a/b.ts", 9),
  ]);
  expect(
    rows.map((row) =>
      row.kind === "file"
        ? `${row.directory}|${row.name}|${row.matchCount}`
        : `${row.match.path}:${row.match.lineNumber}`,
    ),
  ).toEqual(["src/a|b.ts|2", "src/a/b.ts:3", "src/a/b.ts:9", "|README.md|1", "README.md:1"]);
  expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
});

it("drops the indent and marks every match", () => {
  expect(excerpt("    const a = a;", { start: 10, end: 11 }, { start: 14, end: 15 })).toBe(
    "const [a] = [a];",
  );
});

it("starts near a match far along the line and cuts a very long one", () => {
  const line = `${"x".repeat(300)}needle${"y".repeat(5_000)}`;
  const shown = excerpt(line, { start: 300, end: 306 });
  expect(shown.startsWith(`…${"x".repeat(24)}[needle]yyy`)).toBe(true);
  expect(shown.length).toBeLessThan(220);
});

it("shows a match of the indent itself, and ignores ranges past the line", () => {
  expect(excerpt("  a", { start: 0, end: 2 }, { start: 9, end: 12 })).toBe("[  ]a");
});

it("does not repeat text where ranges overlap", () => {
  expect(excerpt("abcdef", { start: 1, end: 4 }, { start: 2, end: 5 })).toBe("a[bcd][e]f");
});
