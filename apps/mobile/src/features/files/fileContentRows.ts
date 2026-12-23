import type { ProjectContentMatch } from "@t3tools/contracts";

/** Text kept before the first match, so it is on screen without scrolling the line. */
const LEADING_TEXT = 24;
const EXCERPT_LENGTH = 200;

export type FileContentRow =
  | {
      readonly kind: "file";
      readonly key: string;
      readonly path: string;
      readonly name: string;
      readonly directory: string;
      readonly matchCount: number;
    }
  | { readonly kind: "match"; readonly key: string; readonly match: ProjectContentMatch };

/** Matches under a row for their file, with files and lines in the order the server found them. */
export function buildFileContentRows(
  matches: ReadonlyArray<ProjectContentMatch>,
): ReadonlyArray<FileContentRow> {
  const files = new Map<string, ProjectContentMatch[]>();
  for (const match of matches) {
    const fileMatches = files.get(match.path);
    if (fileMatches) fileMatches.push(match);
    else files.set(match.path, [match]);
  }
  return [...files].flatMap(([path, fileMatches]) => {
    const separator = path.lastIndexOf("/");
    return [
      {
        kind: "file" as const,
        key: `file:${path}`,
        path,
        name: path.slice(separator + 1),
        directory: path.slice(0, Math.max(0, separator)),
        matchCount: fileMatches.length,
      },
      ...fileMatches.map((match, index) => ({
        kind: "match" as const,
        key: `match:${path}:${match.lineNumber}:${index}`,
        match,
      })),
    ];
  });
}

/** The part of a matched line worth showing on a narrow screen, split at its matches. */
export function fileContentExcerpt(
  match: Pick<ProjectContentMatch, "lineContent" | "matchRanges">,
): ReadonlyArray<{ readonly text: string; readonly start: number; readonly matched: boolean }> {
  const line = match.lineContent;
  const ranges = match.matchRanges
    .filter((range) => range.end > range.start && range.start < line.length)
    .sort((left, right) => left.start - right.start);
  const indent = line.length - line.trimStart().length;
  const firstMatch = ranges[0]?.start ?? indent;
  const start = Math.max(Math.min(indent, firstMatch), firstMatch - LEADING_TEXT);
  const end = Math.min(line.length, start + EXCERPT_LENGTH);
  const parts: Array<{ text: string; start: number; matched: boolean }> = [];
  const add = (from: number, to: number, matched: boolean) => {
    if (to > from) parts.push({ text: line.slice(from, to), start: from, matched });
  };
  if (start > indent) parts.push({ text: "…", start: -1, matched: false });
  let cursor = start;
  for (const range of ranges) {
    const matchStart = Math.max(cursor, Math.min(range.start, end));
    const matchEnd = Math.max(matchStart, Math.min(range.end, end));
    add(cursor, matchStart, false);
    add(matchStart, matchEnd, true);
    cursor = matchEnd;
  }
  add(cursor, end, false);
  return parts;
}
