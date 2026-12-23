import type { CodeViewDiffItem, FileDiffMetadata, SelectedLineRange } from "@pierre/diffs";
import { parsePatchFiles } from "@pierre/diffs/utils/parsePatchFiles";
import { RunId, type SentReviewComment } from "@t3tools/contracts";
import { StrictMode, type ComponentProps } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

import { act, fakeTimers, render } from "../../../test/render";

import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { buildFileDiffIdentityKey } from "~/lib/diffRendering";
import { reviewCommentContextRecord } from "~/lib/composerContextRecords";
import type { ReviewCommentView } from "~/reviewCommentContext";
import { placeSentReviewComments } from "~/sentReviewComments";
import type { SetSentCommentResolved } from "./useSentReviewComments";

type ViewerProps = Omit<ComponentProps<typeof StyledDiffCodeView<unknown>>, "options"> & {
  options: {
    enableLineSelection: boolean;
    enableGutterUtility: boolean;
    onGutterUtilityClick: (
      range: SelectedLineRange,
      context: { item: CodeViewDiffItem<unknown> },
    ) => void;
  };
};

// Replace only the virtualized viewer; comment editing and submission use the real components.
vi.mock("./StyledDiffCodeView", () => ({
  StyledDiffCodeView: (props: ViewerProps) =>
    props.items
      ?.filter((item) => item.type === "diff")
      .map((item) => (
        <section key={item.id}>
          <button
            disabled={!props.options?.enableLineSelection || !props.options?.enableGutterUtility}
            onClick={() => {
              props.onSelectedLinesChange?.({ id: item.id, range });
              props.options?.onGutterUtilityClick?.(range, { item });
            }}
          >
            Comment on {item.fileDiff.name}
          </button>
          {props.selectedLines?.id === item.id ? (
            <mark>Line {props.selectedLines.range.start}</mark>
          ) : null}
          {item.annotations?.map((annotation) => (
            <div key={`${annotation.side}:${annotation.lineNumber}`}>
              {props.renderAnnotation?.(annotation, item.fileDiff, item)}
            </div>
          ))}
        </section>
      )),
}));

import { AnnotatableCodeView } from "./AnnotatableCodeView";
import { ReviewCommentTray } from "./ReviewCommentTray";
import type { StyledDiffCodeView } from "./StyledDiffCodeView";

const target = DraftId.make("diff-draft-test");
const range: SelectedLineRange = { start: 1, end: 1, side: "additions" };
let container: HTMLDivElement;

function file(
  name: string,
  fileVersion = 1,
  type: FileDiffMetadata["type"] = "change",
  prevName?: string,
  added = ["new"],
) {
  const fileDiff = parsePatchFiles(
    `diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n@@ -1 +1,${added.length} @@\n-old\n${added.map((line) => `+${line}\n`).join("")}`,
    { cacheKeyPrefix: name },
  )[0]!.files[0]!;
  fileDiff.type = type;
  if (prevName) fileDiff.prevName = prevName;
  return {
    fileDiff,
    filePath: name,
    fileKey: buildFileDiffIdentityKey(fileDiff),
    fileVersion,
    collapsed: false,
  };
}

function view(
  files: ReturnType<typeof file>[],
  codeViewKey = "initial",
  pendingFiles: FileDiffMetadata[] = [],
  sent: ReadonlyArray<SentReviewComment> = [],
  onSentCommentResolved: SetSentCommentResolved | null = null,
) {
  const reviewView: ReviewCommentView = {
    sectionId: "unstaged",
    repository: null,
    comparison: "main",
    files: [
      ...files.map(({ fileDiff, fileKey }) => ({ fileDiff, fileKey, state: "loaded" as const })),
      ...pendingFiles.map((fileDiff) => ({
        fileDiff,
        fileKey: buildFileDiffIdentityKey(fileDiff),
        state: "loading" as const,
      })),
    ],
    state: "loaded",
  };
  const sentProps = {
    sentComments: placeSentReviewComments(sent, reviewView),
    onSentCommentResolved,
  };
  return (
    <StrictMode>
      <ReviewCommentTray composerDraftTarget={target} reviewView={reviewView} {...sentProps} />
      <AnnotatableCodeView
        codeViewKey={codeViewKey}
        files={files}
        reviewView={reviewView}
        sectionTitle="Uncommitted"
        composerDraftTarget={target}
        {...sentProps}
        options={{}}
        renderHeaderFilenameSuffix={() => null}
        renderHeaderPrefix={() => null}
        onFileCollapsedChange={() => {}}
      />
    </StrictMode>
  );
}

function click(label: string) {
  const button = Array.from(container.querySelectorAll("button")).find(
    (node) => node.textContent === label || node.ariaLabel === label,
  );
  if (!button) throw new Error(`Missing button: ${label}`);
  return act(() => button.click());
}

function editor() {
  const textarea = container.querySelector("textarea");
  if (!textarea) throw new Error("Comment editor is not available");
  return textarea;
}

function typeComment(text: string) {
  return act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
      editor(),
      text,
    );
    editor().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function saved() {
  const draft = useComposerDraftStore.getState().getComposerDraft(target);
  if (!draft) throw new Error("There is no draft");
  return draft;
}

function setup(): Disposable {
  const reset = () => useComposerDraftStore.setState(useComposerDraftStore.getInitialState(), true);
  reset();
  container = document.createElement("div");
  return { [Symbol.dispose]: reset };
}

describe("diff comment drafts", () => {
  it("keeps the text and selected line through refresh and a provisional lazy patch", async () => {
    using _drafts = setup();
    const original = file("shared.ts", 1, "rename-pure", "old.ts");
    await using screen = await render(view([original]), { container });
    await click("Comment on shared.ts");
    await typeComment("Keep this draft");
    const refreshed = file("shared.ts", 2, "rename-pure", "old.ts");
    await screen.rerender(view([refreshed], "refreshed"));
    expect(editor().value).toBe("Keep this draft");
    expect(container.querySelector("mark")?.textContent).toBe("Line 1");

    await screen.rerender(
      view([], "loading", [
        { ...refreshed.fileDiff, type: "rename-changed", hunks: [], cacheKey: "shared:pending" },
      ]),
    );
    // The placeholder has no lines to hold the editor, but the text stays within reach.
    expect(editor().value).toBe("Keep this draft");
    expect(container.querySelector("section textarea")).toBeNull();
    await screen.rerender(view([refreshed], "loaded"));
    expect(editor().value).toBe("Keep this draft");
    expect(container.querySelector("mark")?.textContent).toBe("Line 1");
    await click("Comment");
    expect(useComposerDraftStore.getState().getComposerDraft(target)?.reviewComments).toEqual([
      expect.objectContaining({
        filePath: "shared.ts",
        text: "Keep this draft",
        selection: { ...range, endSide: "additions" },
      }),
    ]);
    expect(container.querySelector("p")?.textContent).toBe("Keep this draft");
  });

  it("moves the open editor with its line and saves the lines it was opened on", async () => {
    using _drafts = setup();
    await using screen = await render(view([file("a.ts")]), { container });
    await click("Comment on a.ts");
    await typeComment("Why?");
    await screen.rerender(view([file("a.ts", 2, "change", undefined, ["one", "two", "new"])]));
    expect(editor().value).toBe("Why?");
    expect(container.querySelector("mark")?.textContent).toBe("Line 3");

    // The line goes away before the comment is saved.
    await screen.rerender(view([file("a.ts", 3, "change", undefined, ["one", "two"])]));
    expect(editor().value).toBe("Why?");
    expect(container.querySelector("mark")).toBeNull();
    await click("Comment");
    expect(saved().reviewComments).toMatchObject([
      { text: "Why?", rangeLabel: "+3", diff: "@@ -0,0 +3,1 @@\n+new", possiblyAddressed: true },
    ]);
  });
});

it("keeps the focus where it is when the open editor's line moves or goes away", async () => {
  using _drafts = setup();
  const elsewhere = document.createElement("input");
  document.body.append(container, elsewhere);
  using _attached = {
    [Symbol.dispose]: () => {
      elsewhere.remove();
      container.remove();
    },
  };
  await using screen = await render(view([file("a.ts")]), { container });
  // The editor asks for the focus one frame after it mounts.
  using _timers = fakeTimers();
  const frame = () => act(() => vi.advanceTimersByTime(20));
  await click("Comment on a.ts");
  await frame();
  expect(document.activeElement).toBe(editor());

  const moved = view([file("a.ts", 2, "change", undefined, ["one", "new"])]);
  const gone = view([file("a.ts", 3, "change", undefined, ["one"])]);
  // Someone typing in the comment keeps typing there.
  for (const next of [moved, gone]) {
    await screen.rerender(next);
    await frame();
    expect(document.activeElement).toBe(editor());
  }
  elsewhere.focus();
  for (const next of [moved, gone]) {
    await screen.rerender(next);
    await frame();
    expect(document.activeElement).toBe(elsewhere);
  }
});

describe("saved diff comments", () => {
  it("follow the code, are listed once it is gone, and can be resolved and reopened", async () => {
    using _drafts = setup();
    await using screen = await render(view([file("a.ts")]), { container });
    await click("Comment on a.ts");
    await typeComment("Why?");
    await click("Comment");

    await screen.rerender(view([file("a.ts", 2, "change", undefined, ["above", "new"])]));
    expect(saved().reviewComments).toMatchObject([{ rangeLabel: "+2", selection: { start: 2 } }]);
    expect(screen.container.textContent).not.toContain("Possibly addressed");

    // The whole file leaves the diff.
    await screen.rerender(view([]));
    expect(container.textContent).toContain("Possibly addressed");
    expect(container.textContent).toContain("Why?");
    expect(saved().reviewComments).toMatchObject([{ possiblyAddressed: true }]);

    await screen.rerender(view([file("a.ts")]));
    expect(container.textContent).not.toContain("Possibly addressed");
    expect(saved().reviewComments[0]).not.toHaveProperty("possiblyAddressed");

    await click("Resolve comment");
    expect(saved()).toMatchObject({ prompt: "", reviewComments: [] });
    expect(container.textContent).not.toContain("Why?");
    await click("Resolved comments (1)");
    expect(container.textContent).toContain("Why?");
    await click("Reopen comment");
    expect(saved().reviewComments).toMatchObject([{ text: "Why?", rangeLabel: "+1" }]);
    expect(saved().prompt).toContain("a.ts");
    expect(container.textContent).not.toContain("Resolved comments");
  });
});

it("shows sent comments apart from the draft, and leaves the draft alone when they are resolved", async () => {
  using _drafts = setup();
  await using screen = await render(view([file("a.ts")]), { container });
  await click("Comment on a.ts");
  await typeComment("Fix this");
  await click("Comment");
  const sent: SentReviewComment = {
    record: reviewCommentContextRecord(saved().reviewComments[0]!),
    runId: RunId.make("run"),
    runFinished: false,
    resolved: false,
  };
  await act(() => useComposerDraftStore.getState().clearComposerContent(target));
  const onResolved = vi.fn<SetSentCommentResolved>();
  const show = (
    lines: string[],
    comment: SentReviewComment,
    setResolved: SetSentCommentResolved | null = onResolved,
  ) =>
    screen.rerender(
      view([file("a.ts", 1, "change", undefined, lines)], "initial", [], [comment], setResolved),
    );
  const label = (name: string) => container.querySelector(`[aria-label="${name}"]`);

  await show(["new"], sent);
  expect(container.querySelector("section p")?.textContent).toBe("Fix this");
  expect(container.querySelector('[data-slot="badge"]')?.textContent).toBe("Sent");
  expect(label("Delete comment")).toBeNull();

  const finished = { ...sent, runFinished: true };
  await show(["above", "new"], finished);
  expect(container.querySelector('[data-slot="badge"]')?.textContent).toBe("Sent, still open");
  expect(label("Comments not shown in the diff")).toBeNull();

  await show(["fixed"], finished);
  expect(label("Comments not shown in the diff")?.textContent).toContain(
    "Sent, possibly addressed",
  );
  await click("Resolve comment");
  expect(onResolved).toHaveBeenLastCalledWith(sent.record.contextId, true);

  await show(["fixed"], { ...finished, resolved: true });
  expect(container.textContent).not.toContain("Fix this");
  await click("Resolved comments (1)");
  await click("Reopen comment");
  expect(onResolved).toHaveBeenLastCalledWith(sent.record.contextId, false);
  expect(useComposerDraftStore.getState().getComposerDraft(target)).toBeNull();

  // A read-only session sees the same comments without the controls.
  await show(["fixed"], { ...finished, resolved: true }, null);
  expect(container.textContent).toContain("Fix this");
  expect(label("Reopen comment")).toBeNull();
  await show(["new"], finished, null);
  expect(container.textContent).toContain("Sent, still open");
  expect(label("Resolve comment")).toBeNull();
});
