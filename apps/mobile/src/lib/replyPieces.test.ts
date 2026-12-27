import { describe, expect, it } from "vite-plus/test";

import { splitReplyPieces } from "./replyPieces";
import { splitReplyPieces as splitAndroidReplyPieces } from "./replyPieces.android";

const shape = (markdown: string, label?: Parameters<typeof splitReplyPieces>[1]) =>
  splitReplyPieces(markdown, label).map((piece) => [piece.kind, piece.markdown]);

describe("splitReplyPieces", () => {
  it.each(["```ts\nnotes.sort();\n```", "    notes.sort();", "| a | b |\n| - | - |\n| 1 | 2 |"])(
    "keeps %s in the same bubble as its explanation",
    (block) => {
      for (const markdown of [
        `Before\n\n${block}\n\nAfter`,
        `${block}\n\nAfter`,
        `Before\n\n${block}`,
      ]) {
        expect(shape(markdown)).toEqual([["prose", markdown]]);
      }
      expect(shape(block)).toEqual([["block", block]]);
    },
  );

  it("only separates standalone media from the surrounding markdown", () => {
    const table = "| a | b |\n| - | - |\n| 1 | 2 |";
    expect(shape(`Before\n\n${table}\n\n![shot](a.png)\n\nAfter`)).toEqual([
      ["prose", `Before\n\n${table}`],
      ["card", "![shot](a.png)"],
      ["prose", "After"],
    ]);
    expect(shape('Look\n\n<p align="center"><img src="a.png"></p>')).toEqual([
      ["prose", "Look"],
      ["card", '<p align="center"><img src="a.png"></p>'],
    ]);
    expect(shape("![shot][one]\n\n[one]: a.png")).toEqual([["card", "![shot][one]"]]);
  });

  it("wraps plain tables inside one reply and preserves the original Markdown for copying", () => {
    const results =
      "| Browser tests | Runs that crashed |\n| --- | ---: |\n| With the fix | 3 of 8 |";
    const roadmap =
      "Phase | Deliverable | Effort\n--- | --- | ---\n1 | Evaluation and tracking | Small";
    const markdown = `Before\n\n${results}\n\n${roadmap}\n\nAfter`;
    const [reply] = splitReplyPieces(markdown);
    expect(reply?.parts?.map((part) => part.markdown)).toEqual([
      "Before",
      results,
      roadmap,
      "After",
    ]);
    expect(reply?.parts?.[1]?.table).toMatchObject({
      align: [null, "right"],
      rows: [
        ["Browser tests", "Runs that crashed"],
        ["With the fix", "3 of 8"],
      ],
    });
    expect(reply?.parts?.[2]?.table?.rows[1]).toEqual(["1", "Evaluation and tracking", "Small"]);
    for (const part of reply!.parts!) {
      expect(markdown.slice(part.sourceOffset, part.sourceOffset + part.markdown.length)).toBe(
        part.markdown,
      );
    }
  });

  it("keeps a table in place while the next row streams in", () => {
    const markdown = "Before\n\n| Step | Status |\n| --- | --- |\n| 1 | Done |\n";
    for (const suffix of ["| 2", "| 2 |", "| 2 | Ready |"]) {
      const table = splitReplyPieces(markdown + suffix)[0]?.parts?.[1];
      expect(table?.sourceOffset).toBe("Before\n\n".length);
      expect(table?.table?.rows[2]).toEqual(["2", suffix.includes("Ready") ? "Ready" : ""]);
    }
  });

  it.each([
    "| File | Result |\n| --- | --- |\n| [Open](a.ts) | **New** |",
    "| Step | Skill |\n| --- | --- |\n| Review | $review |",
    "| Step | Model |\n| --- | --- |\n| Plan | model:codex/gpt-6.1 |",
    "| Formula | Value |\n| --- | --- |\n| $2^2$ | 4 |",
    "a | b | c | d\n--- | --- | --- | ---\n1 | 2 | 3 | 4",
    "```md\n| a | b |\n| - | - |\n| 1 | 2 |\n```",
  ])("keeps rich, wide and fenced tables native: %s", (markdown) => {
    expect(splitReplyPieces(markdown)).toEqual([{ kind: "block", markdown, sourceOffset: 0 }]);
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
    const image = "![shot](a.png)";
    expect(
      shape(`${image}\n\n---\n\n${image}\n\n<!-- note -->\n\n${image}\n\n[a]: https://a.dev`),
    ).toEqual([
      ["card", image],
      ["card", image],
      ["card", image],
    ]);
  });

  it("draws nothing for text with only definitions, comments or rules", () => {
    for (const markdown of ["[a]: https://a.dev", "\n\n<!-- note -->\n", "---", " \n"]) {
      expect(shape(markdown)).toEqual([]);
    }
    expect(shape("[a](https://a.dev)")).toEqual([["prose", "[a](https://a.dev)"]]);
  });

  it("keeps an indented fence's opening indentation", () => {
    expect(shape("![shot](a.png)\n\n  ```\n  x\n  ```")[1]).toEqual(["block", "  ```\n  x\n  ```"]);
  });

  it("keeps each piece's offset while a reply streams", () => {
    const full =
      "\n\nIntro text.\n\n```ts\nconst a = 1;\nconst b = 2;\n```\n\n![shot](a.png)\n\nThe end.\n\n| a |\n| - |\n| 1 |";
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
