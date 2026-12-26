import { describe, expect, it } from "vite-plus/test";

import { splitReplyPieces } from "./replyPieces";
import { splitReplyPieces as splitAndroidReplyPieces } from "./replyPieces.android";

const shape = (markdown: string, label?: Parameters<typeof splitReplyPieces>[1]) =>
  splitReplyPieces(markdown, label).map((piece) => [piece.kind, piece.markdown]);

describe("splitReplyPieces", () => {
  it("gives a top-level fence its own card between the prose around it", () => {
    const fence = "```ts\nnotes.sort();\n```";
    const markdown = `Done:\n\n${fence}\n\nAll tests pass.\n\nWant more?`;
    const pieces = splitReplyPieces(markdown);
    expect(pieces.map((piece) => [piece.kind, piece.markdown])).toEqual([
      ["prose", "Done:"],
      ["card", fence],
      ["prose", "All tests pass.\n\nWant more?"],
    ]);
    for (const piece of pieces) {
      expect(markdown.slice(piece.sourceOffset)).toMatch(piece.markdown.slice(0, 5));
    }
  });

  it("cuts out tables and standalone images", () => {
    const table = "| a | b |\n| - | - |\n| 1 | 2 |";
    expect(shape(`Before\n\n${table}\n\n![shot](a.png)\n\nAfter`)).toEqual([
      ["prose", "Before"],
      ["card", table],
      ["card", "![shot](a.png)"],
      ["prose", "After"],
    ]);
    expect(shape('Look\n\n<p align="center"><img src="a.png"></p>')).toEqual([
      ["prose", "Look"],
      ["card", '<p align="center"><img src="a.png"></p>'],
    ]);
    expect(shape("![shot][one]\n\n[one]: a.png")).toEqual([["card", "![shot][one]"]]);
  });

  it("keeps blocks inside lists and quotes, and inline images, in their bubble", () => {
    for (const markdown of [
      "- step\n\n  ```sh\n  ls\n  ```",
      "> ```sh\n> ls\n> ```",
      "An ![icon](a.png) in a line",
      "a | b, not a table",
      "Plain text.",
    ]) {
      expect(shape(markdown)).toEqual([["prose", markdown]]);
    }
  });

  it("leaves an image embed that renders as a file link in its bubble", () => {
    const markdown = "See\n\n![notes](notes.pdf)";
    expect(shape(markdown, () => "notes.pdf")).toEqual([["prose", markdown]]);
  });

  it("makes no empty bubble from rules, comments and definitions between cards", () => {
    const fence = "```\nx\n```";
    expect(
      shape(`${fence}\n\n---\n\n${fence}\n\n<!-- note -->\n\n${fence}\n\n[a]: https://a.dev`),
    ).toEqual([
      ["card", fence],
      ["card", fence],
      ["card", fence],
    ]);
  });

  it("draws nothing for text with only definitions, comments or rules", () => {
    for (const markdown of ["[a]: https://a.dev", "\n\n<!-- note -->\n", "---", " \n"]) {
      expect(shape(markdown)).toEqual([]);
    }
    expect(shape("[a](https://a.dev)")).toEqual([["prose", "[a](https://a.dev)"]]);
  });

  it("keeps an indented fence's opening indentation", () => {
    expect(shape("Text\n\n  ```\n  x\n  ```")[1]).toEqual(["card", "  ```\n  x\n  ```"]);
  });

  it("keeps each piece's offset while a reply streams", () => {
    const full =
      "\n\nIntro text.\n\n```ts\nconst a = 1;\nconst b = 2;\n```\n\nThe end.\n\n| a |\n| - |\n| 1 |";
    const known = new Map(splitReplyPieces(full).map((piece) => [piece.sourceOffset, piece.kind]));
    for (let length = 3; length <= full.length; length += 1) {
      for (const piece of splitReplyPieces(full.slice(0, length))) {
        expect(known.has(piece.sourceOffset)).toBe(true);
      }
    }
  });

  it("does not split on Android", () => {
    const markdown = "a\n\n```\nb\n```";
    expect(splitAndroidReplyPieces(markdown)).toEqual([
      { kind: "prose", markdown, sourceOffset: 0 },
    ]);
  });
});
