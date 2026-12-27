export interface ReplyTable {
  readonly align: readonly ("left" | "right" | "center" | null)[];
  readonly rows: readonly (readonly string[])[];
}

export interface ReplyPart {
  readonly markdown: string;
  readonly sourceOffset: number;
  readonly table?: ReplyTable;
}

export interface ReplyPiece {
  /** A block-only bubble has no tappable text. A card is standalone media. */
  readonly kind: "prose" | "block" | "card";
  readonly markdown: string;
  readonly sourceOffset: number;
  /** Only split the native Markdown document when a table needs wrapping cells. */
  readonly parts?: readonly ReplyPart[];
}

/** Names the file an image embed renders as a link to, or null when it renders as media. */
export type FileEmbedLabel = (href: string, standalone: boolean) => string | null;
