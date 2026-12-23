import { parsePatchFiles } from "@pierre/diffs/utils/parsePatchFiles";
import { RunId, type SentReviewComment } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { reviewCommentContextRecord } from "./lib/composerContextRecords";
import { buildDiffReviewComment, type ReviewCommentView } from "./reviewCommentContext";
import { placeSentReviewComments } from "./sentReviewComments";

function view(lines: ReadonlyArray<string>, overrides: Partial<ReviewCommentView> = {}) {
  const files = lines.length
    ? parsePatchFiles(
        `diff --git a/app.ts b/app.ts\n--- a/app.ts\n+++ b/app.ts\n@@ -1 +1,${lines.length} @@\n-old\n${lines.map((line) => `+${line}\n`).join("")}`,
      )[0]!.files
    : [];
  return {
    sectionId: "unstaged",
    repository: null,
    comparison: "main",
    files: files.map((fileDiff) => ({ fileDiff, fileKey: "app.ts", state: "loaded" as const })),
    state: "loaded" as const,
    ...overrides,
  } satisfies ReviewCommentView;
}

function sent(
  fields: Partial<Omit<SentReviewComment, "record">> = {},
  sectionId = "unstaged",
): SentReviewComment {
  const original = view(["bug"]);
  const comment = buildDiffReviewComment({
    id: "comment",
    sectionId,
    sectionTitle: "Uncommitted",
    filePath: "app.ts",
    fileDiff: original.files[0]!.fileDiff,
    range: { start: 1, end: 1, side: "additions" },
    text: "Fix this",
    repository: null,
    comparison: original.comparison,
  })!;
  return {
    record: reviewCommentContextRecord(comment),
    runId: RunId.make("run"),
    runFinished: true,
    resolved: false,
    ...fields,
  };
}

describe("placeSentReviewComments", () => {
  it.each([
    ["still says sent while the agent works", sent({ runFinished: false }), view([]), "sent", null],
    ["is open where its text is", sent(), view(["bug"]), "open", 1],
    ["moves with its text", sent(), view(["above", "bug"]), "open", 2],
    ["may be addressed once its text is gone", sent(), view(["fix"]), "possibly-addressed", null],
    ["may be addressed once its file is gone", sent(), view([]), "possibly-addressed", null],
    [
      "proves nothing from another comparison",
      sent(),
      view([], { comparison: "dev" }),
      "outside",
      null,
    ],
    ["is resolved wherever its text is", sent({ resolved: true }), view(["bug"]), "resolved", null],
    [
      "is only sent on a turn's diff, which never changes",
      sent({}, "turn:1"),
      view(["bug"], { sectionId: "turn:1" }),
      "sent",
      1,
    ],
  ] as const)("%s", (_name, comment, current, progress, line) => {
    const [placed] = placeSentReviewComments([comment], current);
    expect(placed).toMatchObject({
      contextId: comment.record.contextId,
      progress,
      placed: line !== null,
    });
    expect(placed?.range?.start ?? null).toBe(line);
    expect(placed?.comment.text).toBe("Fix this");
  });

  it.each([
    ["another section", view(["bug"], { sectionId: "branch" })],
    ["a diff still loading", view([], { state: "loading" })],
    ["another repository", view(["bug"], { repository: "lib" })],
  ])("leaves out a comment on %s", (_name, current) => {
    expect(placeSentReviewComments([sent()], current)).toEqual([]);
  });
});
