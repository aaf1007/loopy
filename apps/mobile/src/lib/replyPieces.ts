import type { Root, RootContent, Table } from "mdast";

import { markdownWithHtml, parseMarkdown } from "./markdownDocument";
import type { FileEmbedLabel, ReplyPiece, ReplyTable } from "./replyPieces.types";

export type { FileEmbedLabel, ReplyPiece } from "./replyPieces.types";

// Fences, tables, images and indented code; other text is one bubble without a parse.
const MAY_HOLD_BLOCK = /```|~~~|\||!\[|<img\b|^(?: {4}| {0,3}\t)/im;
// Definitions, HTML and rules, which can leave a bubble with nothing in it.
const MAY_BE_EMPTY = /^\s*[[<*_-]/;
// Native Markdown also recognizes math, skills, model mentions and directives in plain text nodes.
const ENRICHED_CELL = /\$[^$]+\$|\p{Sc}[\p{L}_]|model:|:codex-/u;

function standaloneImageHref(node: RootContent, root: Root): string | null {
  if (node.type !== "paragraph" || node.children.length !== 1) return null;
  const [image] = node.children;
  if (image?.type === "image") return image.url;
  if (image?.type !== "imageReference") return null;
  const definition = root.children.find(
    (child) => child.type === "definition" && child.identifier === image.identifier,
  );
  return definition?.type === "definition" ? definition.url : null;
}

// Native tables scroll at their intrinsic width. Keep their rich cells and single drawing
// surface for large tables, but let short plain tables wrap to the bubble's width.
function wrappingTable(node: Table): ReplyTable | undefined {
  const columns = node.children[0]?.children.length ?? 0;
  if (columns < 2 || columns > 3 || node.children.length > 24) return;
  const rows: string[][] = [];
  for (const row of node.children) {
    if (row.children.length > columns) return;
    const cells = Array<string>(columns).fill("");
    for (const [column, cell] of row.children.entries()) {
      const [text] = cell.children;
      if (cell.children.length > 1 || (text && text.type !== "text")) return;
      if (text && ENRICHED_CELL.test(text.value)) return;
      cells[column] = text?.value ?? "";
    }
    rows.push(cells);
  }
  return { align: node.align ?? [], rows };
}

interface PartRange {
  readonly start: number;
  end: number;
  readonly table: ReplyTable | undefined;
}

/** Standalone media separates bubbles. A table or code block stays with its explanation. */
export function splitReplyPieces(
  markdown: string,
  fileEmbedLabel?: FileEmbedLabel,
): ReadonlyArray<ReplyPiece> {
  const firstCharacter = markdown.search(/\S/);
  if (firstCharacter === -1) return [];
  // Matches the offset the first piece keeps once a card arrives, so its bubble does not remount.
  const whole: ReplyPiece = {
    kind: "prose",
    markdown,
    sourceOffset: markdown.lastIndexOf("\n", firstCharacter) + 1,
  };
  if (!MAY_HOLD_BLOCK.test(markdown) && !MAY_BE_EMPTY.test(markdown)) return [whole];
  const root = parseMarkdown(markdown);
  const isImage = (node: RootContent, within: Root) => {
    const href = standaloneImageHref(node, within);
    return href !== null && !fileEmbedLabel?.(href, true);
  };
  // Raw HTML such as `<p align="center"><img></p>` becomes an image only once it is flattened.
  const holdsOnlyImages = (source: string) => {
    if (!/<img\b/i.test(source)) return false;
    const flattened = parseMarkdown(markdownWithHtml(source));
    return (
      flattened.children.length > 0 &&
      flattened.children.every((child) => isImage(child, flattened))
    );
  };

  const pieces: Array<{ kind: ReplyPiece["kind"]; parts: PartRange[] }> = [];
  for (const node of root.children) {
    const nodeStart = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (nodeStart === undefined || end === undefined) return [whole];
    // An indented block's own offset skips the indentation its later lines still carry.
    const start = markdown.lastIndexOf("\n", nodeStart - 1) + 1;
    const source = markdown.slice(nodeStart, end);
    const card =
      isImage(node, root) ||
      ((node.type === "html" || node.type === "paragraph") && holdsOnlyImages(source));
    if (
      node.type === "definition" ||
      node.type === "thematicBreak" ||
      (node.type === "html" && markdownWithHtml(source).trim() === "")
    )
      continue;
    const table = node.type === "table" ? wrappingTable(node) : undefined;
    const prose = node.type !== "code" && node.type !== "table";
    const last = pieces.at(-1);
    if (card || !last || last.kind === "card") {
      pieces.push({
        kind: card ? "card" : prose ? "prose" : "block",
        parts: [{ start, end, table }],
      });
      continue;
    }
    if (prose) last.kind = "prose";
    const previous = last.parts.at(-1)!;
    if (table || previous.table) last.parts.push({ start, end, table });
    else previous.end = end;
  }
  return pieces.map(({ kind, parts }) => {
    const first = parts[0]!;
    const piece =
      pieces.length === 1 && kind !== "card"
        ? { ...whole, kind }
        : {
            kind,
            markdown: markdown.slice(first.start, parts.at(-1)!.end),
            sourceOffset: first.start,
          };
    if (parts.length === 1 && !first.table) return piece;
    return {
      ...piece,
      parts: parts.map(({ start, end, table }) => ({
        sourceOffset: start,
        markdown: markdown.slice(start, end),
        ...(table && { table }),
      })),
    };
  });
}
