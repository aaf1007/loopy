import type { Root, RootContent } from "mdast";

import { markdownWithHtml, parseMarkdown } from "./markdownDocument";
import type { FileEmbedLabel, ReplyPiece } from "./replyPieces.types";

export type { FileEmbedLabel, ReplyPiece } from "./replyPieces.types";

// Fences, tables, images and indented code; other text is one bubble without a parse.
const MAY_HOLD_CARD = /```|~~~|\||!\[|<img\b|^(?: {4}| {0,3}\t)/im;
// Definitions, HTML and rules, which can leave a bubble with nothing in it.
const MAY_BE_EMPTY = /^\s*[[<*_-]/;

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

/**
 * Cuts the top-level code blocks, tables and standalone images of a reply out of its prose. A
 * block inside a list or quote stays in the prose around it. Text that draws nothing has no piece.
 */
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
  if (!MAY_HOLD_CARD.test(markdown) && !MAY_BE_EMPTY.test(markdown)) return [whole];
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

  const pieces: Array<{ kind: ReplyPiece["kind"]; start: number; end: number; empty: boolean }> =
    [];
  for (const node of root.children) {
    const nodeStart = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (nodeStart === undefined || end === undefined) return [whole];
    // An indented block's own offset skips the indentation its later lines still carry.
    const start = markdown.lastIndexOf("\n", nodeStart - 1) + 1;
    const source = markdown.slice(nodeStart, end);
    const card =
      node.type === "code" ||
      node.type === "table" ||
      isImage(node, root) ||
      ((node.type === "html" || node.type === "paragraph") && holdsOnlyImages(source));
    // Text that draws nothing must not become an empty bubble.
    const empty =
      node.type === "definition" ||
      node.type === "thematicBreak" ||
      (node.type === "html" && markdownWithHtml(source).trim() === "");
    const last = pieces.at(-1);
    if (!card && last?.kind === "prose") {
      last.end = end;
      last.empty &&= empty;
    } else {
      pieces.push({ kind: card ? "card" : "prose", start, end, empty });
    }
  }
  if (pieces.length === 1 && pieces[0]!.kind === "prose") return pieces[0]!.empty ? [] : [whole];
  return pieces
    .filter((piece) => !piece.empty)
    .map((piece) => ({
      kind: piece.kind,
      markdown: markdown.slice(piece.start, piece.end),
      sourceOffset: piece.start,
    }));
}
