export interface ReplyPiece {
  /** A card stands between bubbles at full width; prose goes in a bubble. */
  readonly kind: "prose" | "card";
  readonly markdown: string;
  readonly sourceOffset: number;
}

/** Names the file an image embed renders as a link to, or null when it renders as media. */
export type FileEmbedLabel = (href: string, standalone: boolean) => string | null;
