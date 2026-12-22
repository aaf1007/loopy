import { diffArrays } from "diff";

/**
 * Every keystroke passes the whole text from the native input to React and back, and Android lays
 * all of it out again, so this stays far below the 1 MB the server accepts.
 */
export const MOBILE_FILE_EDIT_MAX_BYTES = 64 * 1024;

const LINE_ENDING = /(\r\n|\r|\n)/;

/** A native text input only edits `\n` line endings reliably. */
export function toEditorText(contents: string): string {
  return contents.replace(/\r\n?/g, "\n");
}

/** `draft` with the line endings `original` had: untouched lines keep theirs, new lines take the most common one. */
export function restoreLineEndings(original: string, draft: string): string {
  const parts = original.split(LINE_ENDING);
  const endings = parts.filter((_, index) => index % 2 === 1);
  const counts = new Map<string, number>();
  for (const ending of endings) counts.set(ending, (counts.get(ending) ?? 0) + 1);
  const [common = "\n"] = [...counts].sort((a, b) => b[1] - a[1])[0] ?? [];
  const lines = toEditorText(draft).split("\n");
  if (counts.size <= 1) return lines.join(common);

  const originalLines = parts.filter((_, index) => index % 2 === 0);
  // Past this many changed lines the comparison gets slow; the file then takes one line ending.
  const changes = diffArrays(originalLines, lines, { maxEditLength: 2_000 });
  if (changes === undefined) return lines.join(common);
  const restored: Array<string | undefined> = [];
  let from = 0;
  let replaced: ReadonlyArray<string> = [];
  for (const { added, removed, count } of changes) {
    const old = added ? replaced : endings.slice(from, from + count);
    if (!added) from += count;
    // An edited line shows up as removed then added, so it still has an ending to keep.
    replaced = removed ? old : [];
    if (!removed) for (let index = 0; index < count; index++) restored.push(old[index]);
  }
  return lines
    .map((line, index) => (index === lines.length - 1 ? line : line + (restored[index] ?? common)))
    .join("");
}

const STRAIGHT_QUOTES: Readonly<Record<string, string>> = {
  "“": '"',
  "”": '"',
  "„": '"',
  "‘": "'",
  "’": "'",
  "‚": "'",
};

/**
 * iOS types “ for " and — for --, and React Native has no prop that turns it off. Puts back what
 * was typed. Pasted text, and a dash that replaced nothing, stay as they are.
 */
export function undoSmartPunctuation(previous: string, next: string): string {
  if (previous === next) return next;
  const shorter = Math.min(previous.length, next.length);
  let start = 0;
  while (start < shorter && previous[start] === next[start]) start++;
  let end = 0;
  while (
    end < shorter - start &&
    previous[previous.length - 1 - end] === next[next.length - 1 - end]
  ) {
    end++;
  }
  const removed = previous.slice(start, previous.length - end);
  const inserted = next.slice(start, next.length - end);
  const typed = inserted
    .replace(/[“”„‘’‚]/g, (quote) => STRAIGHT_QUOTES[quote] ?? quote)
    .replace(/^[–—]/, (dash) =>
      /^-+$/.test(removed) ? removed + (inserted.length === 1 ? "-" : "") : dash,
    );
  // A fast typist's next key can arrive before the input shows the last correction.
  const repeatsCorrection = removed.length > 0 && typed.startsWith(removed);
  return inserted.length === 1 || repeatsCorrection
    ? next.slice(0, start) + typed + next.slice(next.length - end)
    : next;
}
