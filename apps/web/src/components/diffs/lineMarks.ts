import type { FileDiffMetadata } from "@pierre/diffs";

type LineMark = "added" | "modified" | "removed";
/** By line number. "removed" marks the line above the deleted ones, or the first line. */
export type LineMarks = ReadonlyMap<number, LineMark>;

export const LINE_MARKS_UNSAFE_CSS = `
[data-column-number][data-change="added"] { box-shadow: inset 3px 0 var(--color-emerald-500); }
[data-column-number][data-change="modified"] { box-shadow: inset 3px 0 var(--color-blue-500); }
[data-column-number][data-change="removed"] { box-shadow: inset 3px -2px var(--color-red-500); }
`;

export function diffLineMarks(diff: FileDiffMetadata): LineMarks {
  const marks = new Map<number, LineMark>();
  for (const hunk of diff.hunks) {
    // A patch without the whole file indexes only the lines it carries.
    const linesAbove = hunk.additionStart - (hunk.additionCount === 0 ? 0 : 1);
    const offset = linesAbove - hunk.additionLineIndex;
    for (const block of hunk.hunkContent) {
      if (block.type !== "change") continue;
      const above = block.additionLineIndex + offset;
      if (!block.additions) marks.set(Math.max(1, above), "removed");
      for (let index = 1; index <= block.additions; index++) {
        marks.set(above + index, block.deletions ? "modified" : "added");
      }
    }
  }
  return marks;
}

function splitLines(contents: string) {
  const lines = contents.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/** Marks for `after`, an edit of the `before` that `marks` describes, without the original text. */
export function carryLineMarks(marks: LineMarks, before: string, after: string): LineMarks {
  if (before === after) return marks;
  const from = splitLines(before);
  const to = splitLines(after);
  const shortest = Math.min(from.length, to.length);
  let above = 0;
  while (above < shortest && from[above] === to[above]) above++;
  let below = 0;
  while (below < shortest - above && from.at(-1 - below) === to.at(-1 - below)) below++;

  const carried = new Map<number, LineMark>();
  let lostOriginalLine = false;
  for (let line = 1; line <= from.length; line++) {
    const mark = marks.get(line);
    if (line > above && line <= from.length - below) lostOriginalLine ||= mark !== "added";
    else if (mark) carried.set(line <= above ? line : line + to.length - from.length, mark);
  }
  for (let line = above + 1; line <= to.length - below; line++) {
    const replacesOriginal = line <= from.length - below && marks.get(line) !== "added";
    carried.set(line, replacesOriginal ? "modified" : "added");
  }
  if (lostOriginalLine && above + below === to.length) {
    const line = Math.max(1, above);
    if (!carried.has(line)) carried.set(line, "removed");
  }
  return carried;
}

export function paintLineMarks(container: HTMLElement, marks: LineMarks | null) {
  const cells = container.shadowRoot?.querySelectorAll<HTMLElement>("[data-column-number]") ?? [];
  for (const cell of cells) {
    const mark = marks?.get(Number(cell.dataset.columnNumber));
    if (mark) cell.dataset.change = mark;
    else delete cell.dataset.change;
  }
}
