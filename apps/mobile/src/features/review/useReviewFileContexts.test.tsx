import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";
import {
  EnvironmentId,
  ThreadId,
  type ReviewDiffFileContentsInput,
  type ReviewDiffFileContentsResult,
} from "@t3tools/contracts";
import { createTwoFilesPatch } from "diff";
import { AsyncResult } from "effect/reactivity";
import * as Cause from "effect/Cause";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vite-plus/test";

type Answer = AtomCommandResult<ReviewDiffFileContentsResult, Error>;

const reads = vi.hoisted(() => [] as { input: unknown; answer: (result: unknown) => void }[]);
vi.mock("../../state/review", () => ({ reviewEnvironment: { diffFileContents: {} } }));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => (target: { input: unknown }) =>
    new Promise((resolve) => reads.push({ input: target.input, answer: resolve })),
}));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: () => {} }) }));

import { getCachedNativeReviewDiffData } from "./nativeReviewDiffAdapter";
import { getReviewCommentSelection, getSelectedReviewCommentLines } from "./reviewCommentSelection";
import { buildReviewParsedDiff, type ReviewSectionItem } from "./reviewModel";
import { useReviewCommentSelectionController } from "./useReviewCommentSelectionController";
import { useReviewFileContexts } from "./useReviewFileContexts";

const environmentId = EnvironmentId.make("computer");
const threadId = ThreadId.make("thread");
const OLD = `${Array.from({ length: 60 }, (_, index) => `line ${index + 1}`).join("\n")}\n`;
const NEW = OLD.replace("line 30\n", "line 30\nadded\n");
const NEXT = NEW.replace("line 40\n", "line 40\nadded later\n");

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  reads.length = 0;
});

function section(oldContents: string, newContents: string): ReviewSectionItem {
  const diff = createTwoFilesPatch("a/old.ts", "b/new.ts", oldContents, newContents, "", "", {
    context: 3,
  }).replace(
    /^=+\n/,
    "diff --git a/old.ts b/new.ts\nsimilarity index 90%\nrename from old.ts\nrename to new.ts\n",
  );
  return {
    id: "git:branch-range",
    kind: "branch-range",
    title: "Changes",
    subtitle: null,
    diff,
    isLoading: false,
    source: {
      id: "branch-range",
      kind: "branch-range",
      title: "Changes",
      baseRef: "main",
      headRef: "feature",
      diff,
      diffHash: `hash of ${diff}`,
      truncated: false,
    },
  };
}

function Review(props: {
  readonly section: ReviewSectionItem;
  readonly onRefresh: () => Promise<void>;
}) {
  const { contexts, reveal } = useReviewFileContexts({ environmentId, cwd: "/repo", ...props });
  const data = getCachedNativeReviewDiffData({
    parsedDiff: buildReviewParsedDiff(props.section.diff, props.section.id),
    fileContexts: contexts,
  });
  const comments = useReviewCommentSelectionController({
    environmentId,
    threadId,
    selectedSection: props.section,
    nativeReviewDiffData: data,
    viewerPath: () => null,
  });
  const press = (rowId: string, gesture: "tap" | "longPress") =>
    comments.onPressLine({ nativeEvent: { rowId, gesture } } as Parameters<
      typeof comments.onPressLine
    >[0]);
  return data.rows.map((row) => {
    const gap = data.contextGapsByRowId.get(row.id);
    if (gap)
      return (
        <button key={row.id} disabled={!row.actionable} onClick={() => void reveal(gap)}>
          {row.text}
        </button>
      );
    return row.kind === "line" ? (
      <p
        key={row.id}
        onClick={() => press(row.id, "tap")}
        onContextMenu={() => press(row.id, "longPress")}
      >
        {row.content}
      </p>
    ) : null;
  });
}

async function render(first: ReviewSectionItem) {
  const container = document.createElement("div");
  const root = createRoot(container);
  const onRefresh = vi.fn(async () => {});
  const show = (next: ReviewSectionItem) =>
    act(async () => root.render(<Review section={next} onRefresh={onRefresh} />));
  await show(first);
  const buttons = () => [...container.querySelectorAll("button")];
  const line = (content: string) =>
    [...container.querySelectorAll("p")].find((row) => row.textContent === content)!;
  return {
    show,
    onRefresh,
    line,
    gaps: () => buttons().map((button) => button.textContent),
    lineCount: () => container.querySelectorAll("p").length,
    tap: (label: string) =>
      act(async () =>
        buttons()
          .find((button) => button.textContent === label)!
          .click(),
      ),
    click: (content: string) => act(async () => line(content).click()),
    longPress: (content: string) =>
      act(async () =>
        line(content).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true })),
      ),
    [Symbol.asyncDispose]: () => act(async () => root.unmount()),
  };
}

const answer = (index: number, result: Answer) => act(async () => reads[index]!.answer(result));
const contents = (oldContents: string, newContents: string): Answer =>
  AsyncResult.success({ oldContents, newContents });
const ABOVE = "Show 27 unmodified lines";
const BELOW = "Show unmodified lines below";

it("reads a file only once its hidden lines are asked for, and only once", async () => {
  await using screen = await render(section(OLD, NEW));
  expect(screen.gaps()).toEqual([ABOVE, BELOW]);
  expect(reads).toEqual([]);

  await screen.tap(BELOW);
  expect(screen.gaps()).toEqual([ABOVE, "Loading file..."]);
  expect(reads.map((read) => read.input)).toEqual([
    {
      cwd: "/repo",
      sourceKind: "branch-range",
      changeType: "rename-changed",
      baseRef: "main",
      headRef: "feature",
      oldPath: "old.ts",
      newPath: "new.ts",
    } satisfies ReviewDiffFileContentsInput,
  ]);
  await answer(0, contents(OLD, NEW));
  expect(screen.gaps()).toEqual([ABOVE]);
  await screen.tap(ABOVE);
  expect(screen.gaps()).toEqual([]);
  expect(screen.lineCount()).toBe(61);
  expect(reads).toHaveLength(1);
});

it("says a file could not be read and reads it again on the next tap", async () => {
  await using screen = await render(section(OLD, NEW));
  await screen.tap(ABOVE);
  await answer(0, AsyncResult.failure(Cause.fail(new Error("offline"))));
  expect(screen.gaps()).toEqual(["Could not read this file. Tap to retry.", BELOW]);
  await screen.tap("Could not read this file. Tap to retry.");
  await answer(1, contents(OLD, NEW));
  expect(screen.gaps()).toEqual(["Show 27 unmodified lines"]);
});

it("refreshes the diff instead of showing lines of a file edited since", async () => {
  await using screen = await render(section(OLD, NEW));
  await screen.tap(ABOVE);
  await answer(0, contents(OLD, NEXT));
  expect(screen.gaps()).toEqual(["This file changed. Tap to refresh.", BELOW]);
  expect(screen.lineCount()).toBe(7);
  await screen.tap(BELOW);
  expect(screen.onRefresh).not.toHaveBeenCalled();
  await answer(1, contents(OLD, NEXT));
  expect(screen.gaps()).toEqual([ABOVE, "This file changed. Tap to refresh."]);
  await screen.tap("This file changed. Tap to refresh.");
  expect(screen.onRefresh).toHaveBeenCalledOnce();
  await screen.show(section(OLD, NEXT));
  expect(screen.gaps()).not.toContain("This file changed. Tap to refresh.");
  await screen.tap(ABOVE);
  await answer(2, contents(OLD, NEXT));
  expect(screen.gaps()).not.toContain(ABOVE);
});

it("drops an answer for a diff that was replaced while it was read", async () => {
  await using screen = await render(section(OLD, NEW));
  await screen.tap(ABOVE);
  await screen.show(section(OLD, NEXT));
  const lineCount = screen.lineCount();
  await answer(0, contents(OLD, NEW));
  expect(screen.gaps()).toContain(ABOVE);
  expect(screen.lineCount()).toBe(lineCount);
});

it("keeps a comment range on its lines when more are revealed before it ends", async () => {
  await using screen = await render(section(OLD, NEW));
  await screen.longPress("line 29");
  await screen.tap(ABOVE);
  await answer(0, contents(OLD, NEW));
  await screen.click("line 10");
  const { target } = getReviewCommentSelection();
  expect(getSelectedReviewCommentLines(target!).map((line) => line.content)).toEqual(
    Array.from({ length: 20 }, (_, index) => `line ${index + 10}`),
  );
});

it("offers nothing for a turn's diff, which has no files to read", async () => {
  const { source: _source, ...turn } = section(OLD, NEW);
  await using screen = await render({ ...turn, id: "turn:1", kind: "turn" });
  expect(screen.lineCount()).toBe(7);
  expect(screen.gaps()).toEqual([]);
});
