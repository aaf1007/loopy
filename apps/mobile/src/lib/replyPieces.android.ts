import type { FileEmbedLabel, ReplyPiece } from "./replyPieces.types";

export type { FileEmbedLabel, ReplyPiece } from "./replyPieces.types";

export function splitReplyPieces(
  markdown: string,
  _fileEmbedLabel?: FileEmbedLabel,
): ReadonlyArray<ReplyPiece> {
  return [{ kind: "prose", markdown, sourceOffset: 0 }];
}
