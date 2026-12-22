import { describe, expect, it } from "vite-plus/test";

import { recallableComposerPrompt } from "./composerRecall.ts";

describe("recallableComposerPrompt", () => {
  it.each([
    "Render <preview_annotation>",
    "Render\n<preview_annotation>\nhere",
    "Render &lt;preview_annotation&gt;",
  ])("strips an annotation whose comment contains a literal opening tag: %s", (comment) => {
    expect(
      recallableComposerPrompt(
        `Prompt\n<preview_annotation>\nComment: ${comment}\n</preview_annotation>`,
      ),
    ).toBe("Prompt");
  });

  it("preserves a malformed annotation containing a nested opening tag", () => {
    const text =
      "Prompt\n<preview_annotation>\nouter literal\n<preview_annotation>\ninner\n</preview_annotation>";
    expect(recallableComposerPrompt(text)).toBe(text);
  });
  it("does not strip a terminal label embedded in ordinary prose", () => {
    expect(
      recallableComposerPrompt(
        "email@build:7\n<terminal_context>\n- Build line 7:\n  output\n</terminal_context>",
      ),
    ).toBe("email@build:7");
  });
  it("strips legacy send-time context blocks and the ultrathink prefix", () => {
    const sent =
      "Ultrathink:\nInvestigate this\n\n<terminal_context>\n- Terminal 1 lines 12-13:\n  12 | git status\n  13 | On branch main\n</terminal_context>\n\n<element_context>\n- <button>:\n  url: https://example.com\n</element_context>";
    expect(recallableComposerPrompt(sent)).toBe("Investigate this");
  });

  it.each([
    ["Look at @terminal-1:4 please", "Look at please"],
    [
      "@terminal-1:4 typed twice: @terminal-1:4\n    indented  code",
      "typed twice: @terminal-1:4\n    indented  code",
    ],
    [
      "see @terminal-1:40 and @terminal-1:4-12 then @terminal-1:4",
      "see @terminal-1:40 and @terminal-1:4-12 then",
    ],
  ])("removes only the matching legacy terminal label from %s", (typed, expected) => {
    const sent =
      typed + "\n\n<terminal_context>\n- Terminal 1 line 4:\n  4 | ls\n</terminal_context>";
    expect(recallableComposerPrompt(sent)).toBe(expected);
  });

  it("strips only review comments appended at the end", () => {
    const block = '<review_comment filePath="src/app.ts">Keep this configurable.</review_comment>';
    expect(recallableComposerPrompt("Please update this.\n\n" + block)).toBe("Please update this.");
    const midPrompt = "Before\n\n" + block + "\n\nAfter";
    expect(recallableComposerPrompt(midPrompt)).toBe(midPrompt);
    expect(recallableComposerPrompt(midPrompt + "\n\n" + block)).toBe(midPrompt);
  });

  it("removes canonical references without restoring dangling chips", () => {
    const sent =
      "Look at [Terminal](t3-context://v1/terminal/term-1) please\n    indented  code\n![image](t3-context://v1/image/img-1)";
    expect(recallableComposerPrompt(sent)).toBe("Look at please\n    indented  code");
    expect(recallableComposerPrompt("![image](t3-context://v1/image/img-1)")).toBe("");
  });
});
