import { describe, expect, it } from "vite-plus/test";

import type { OrchestrationMessageContext } from "@t3tools/contracts";

import {
  recallableComposerPrompt,
  recallComposerMessage,
  recallComposerMessageWithContext,
} from "./composerRecall.ts";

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

describe("recallComposerMessageWithContext", () => {
  const comment = {
    version: 1,
    kind: "review-comment",
    contextId: "comment-1",
    label: "app.ts:3",
    sectionId: "unstaged",
    sectionTitle: "Unstaged",
    filePath: "src/app.ts",
    startIndex: 0,
    endIndex: 0,
    rangeLabel: "3",
    text: "Keep this configurable.",
    diff: "+const limit = 3;",
  };
  const terminal = {
    version: 1,
    kind: "terminal",
    contextId: "terminal-1",
    label: "Terminal 1:4",
    terminalId: "term-1",
    terminalLabel: "Terminal 1",
    lineStart: 4,
    lineEnd: 4,
    text: "ls",
  };
  const image = {
    version: 1,
    kind: "image",
    contextId: "image-1",
    label: "shot.png",
    attachmentId: "shot",
    name: "shot.png",
    mimeType: "image/png",
    sizeBytes: 3,
  };
  const message = {
    text: "Fix [app.ts:3](t3-context://v1/review-comment/comment-1) and [Terminal 1:4](t3-context://v1/terminal/terminal-1) ![shot.png](t3-context://v1/image/image-1)",
    context: {
      version: 1,
      records: [comment, terminal, image, { ...terminal, contextId: "terminal-unused" }],
    } as unknown as OrchestrationMessageContext,
  };

  it("keeps comments and terminal text, and leaves attachments and unused records out", () => {
    expect(recallComposerMessageWithContext(message)).toEqual({
      prompt:
        "Fix [app.ts:3](t3-context://v1/review-comment/comment-1) and [Terminal 1:4](t3-context://v1/terminal/terminal-1)",
      records: [comment, terminal],
    });
    // Prompt history still recalls the words and mentions alone.
    expect(recallComposerMessage(message)).toEqual({
      prompt: "Fix and",
      mentions: { threadContexts: [], environmentContexts: [] },
    });
  });

  it("turns context an older version wrote into the text back into chips", () => {
    const recalled = recallComposerMessageWithContext({
      text: "Investigate this\n\n<terminal_context>\n- Terminal 1 lines 12-13:\n  12 | git status\n  13 | On branch main\n</terminal_context>",
    });
    expect(recalled.prompt).toMatch(/^Investigate this[\s\S]*t3-context:\/\/v1\/terminal\//);
    expect(recalled.records).toMatchObject([{ kind: "terminal", lineStart: 12, lineEnd: 13 }]);
  });
});
