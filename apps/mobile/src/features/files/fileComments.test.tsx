import {
  COMPOSER_CONTEXT_REVIEW_DIFF_MAX_CHARS,
  EnvironmentId,
  type OrchestrationMessageContext,
  type ReviewCommentContextRecord,
  ThreadId,
} from "@t3tools/contracts";
import { formatComposerContextReference } from "@t3tools/shared/composerContextReferences";
import { Atom, AsyncResult } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type {
  AccessibilityActionInfo,
  NativeSyntheticEvent,
  PressableProps,
  TextInputProps,
} from "react-native";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { NativeReviewDiffViewProps } from "../diffs/nativeReviewDiffSurface";

type Draft = { readonly text: string; readonly context?: OrchestrationMessageContext };

const fixture = vi.hoisted(() => ({
  navigate: vi.fn(),
  input: null as unknown,
  native: null as unknown,
  nativeAvailable: false,
  draft: { text: "" } as unknown,
}));

vi.mock("react-native", () => {
  const Slot = (props: { readonly children?: ReactNode }) => <div>{props.children}</div>;
  return {
    Platform: { OS: "ios", select: (values: { readonly ios: unknown }) => values.ios },
    View: Slot,
    ScrollView: Slot,
    Text: (props: { readonly children?: ReactNode }) => <span>{props.children}</span>,
    TextInput: (props: TextInputProps) => {
      fixture.input = props;
      return null;
    },
    Pressable: (props: PressableProps) => (
      <button
        aria-label={props.accessibilityLabel}
        aria-description={props.accessibilityHint}
        aria-pressed={props.accessibilityState?.selected}
        data-actions={props.accessibilityActions
          ?.map(({ label }: AccessibilityActionInfo) => label)
          .join()}
        onClick={(event) => props.onPress?.(event as never)}
        onContextMenu={(event) => props.onLongPress?.(event as never)}
      >
        {props.children as ReactNode}
      </button>
    ),
    useWindowDimensions: () => ({ width: 390, height: 800 }),
  };
});
vi.mock("@legendapp/list/react-native", () => ({
  LegendList: (props: {
    readonly data: ReadonlyArray<string>;
    readonly renderItem: (row: { item: string; index: number }) => ReactNode;
  }) => <pre>{props.data.map((item, index) => props.renderItem({ item, index }))}</pre>,
}));
vi.mock("react-native-webview", () => ({ WebView: () => null }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
vi.mock("expo-paste-input", () => ({
  TextInputWrapper: (props: { readonly children?: ReactNode }) => props.children,
}));
vi.mock("@t3tools/mobile-source-text", () => ({ SourceText: () => null }));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: fixture.navigate, goBack: () => undefined }),
}));
vi.mock("../../native/NativeScrollViewMarker", () => ({ NativeScrollView: () => null }));
vi.mock("../../native/native-layout-metrics", () => ({ useNativeColumnLayoutMetrics: () => null }));
vi.mock("../../components/ui/RefreshControl", () => ({ RefreshControl: () => null }));
vi.mock("../../components/ui/LoadingStrip", () => ({ LoadingStrip: () => null }));
vi.mock("../../components/ui/SheetHeader", () => ({ SheetHeader: () => null }));
vi.mock("../../components/ui/FilePreviewModal", () => ({ FilePreviewModal: () => null }));
vi.mock("../../components/ComposerAttachmentStrip", () => ({
  ComposerAttachmentStrip: () => null,
}));
vi.mock("../../components/ui/KeyboardSheetBody", () => ({
  KeyboardSheetBody: (props: { readonly children?: ReactNode; readonly toolbar?: ReactNode }) => (
    <section>
      {props.children}
      {props.toolbar}
    </section>
  ),
}));
vi.mock("../../components/ui/ControlPill", () => ({
  ControlPill: (props: { readonly label?: string; readonly onPress?: () => void }) =>
    props.label ? <button onClick={props.onPress}>{props.label}</button> : null,
}));
vi.mock("../../components/ui/Dialog", () => ({ alert: () => undefined }));
vi.mock("../../lib/composerImages", () => ({}));
vi.mock("../../lib/useNativePaste", () => ({ useNativePaste: () => undefined }));
vi.mock("../../lib/useUniwindTheme", () => ({ useUniwindTheme: () => ({}) }));
vi.mock("../../lib/uuid", () => ({ uuidv4: () => "comment-1" }));
vi.mock("../../state/use-remote-environment-registry", () => ({
  setPendingConnectionError: () => undefined,
}));
vi.mock("../../state/use-composer-drafts", () => ({
  scheduleUnusedComposerAttachmentCleanup: () => undefined,
  useComposerDraft: () => fixture.draft,
}));
vi.mock("../../state/use-thread-composer-state", () => ({
  appendReviewCommentToDraft: ({ comment }: { readonly comment: ReviewCommentContextRecord }) => {
    fixture.draft = {
      text: formatComposerContextReference(comment),
      context: { version: 1, records: [comment] },
    };
  },
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "light", themeId: "default" }),
}));
vi.mock("../settings/appearance/useAppearanceCodeSurface", () => ({
  useAppearanceCodeSurface: () => ({
    codeSurface: { rowHeight: 22, gutterWidth: 40, fontSize: 12, lineNumberFontSize: 10 },
    codeWordBreak: !fixture.nativeAvailable,
    nativeSourceStyle: {},
  }),
}));
vi.mock("../review/nativeReviewDiffAdapter", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../review/nativeReviewDiffAdapter")>()),
  createNativeReviewDiffTheme: () => ({}),
}));
vi.mock("../../state/review", () => ({ reviewEnvironment: {} }));
vi.mock("../pull-requests/usePullRequestFileFilter", () => ({
  useHideTestFilesPreference: () => ({ hideTestFiles: false }),
}));
vi.mock("../review/highlightReviewSelectedLines", () => ({
  highlightReviewSelectedLines: () => ({}),
}));
vi.mock("../diffs/nativeReviewDiffSurface", () => ({
  resolveNativeReviewDiffView: () =>
    fixture.nativeAvailable
      ? (props: NativeReviewDiffViewProps) => {
          fixture.native = props;
          return null;
        }
      : null,
}));
const plainText = Atom.make(AsyncResult.success(null));
vi.mock("./sourceHighlightingState", () => ({ sourceHighlightAtom: () => plainText }));

import { ReviewCommentComposerSheet } from "../review/ReviewCommentComposerSheet";
import { clearReviewCommentTarget } from "../review/reviewCommentSelection";
import type { ReviewSectionItem } from "../review/reviewModel";
import { useReviewDiffData } from "../review/useReviewDiffData";
import { SourceFileSurface } from "./SourceFileSurface";
import { useFileCommentSelection } from "./useFileCommentSelection";

const environmentId = EnvironmentId.make("computer");
const threadId = ThreadId.make("thread");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface FileProps {
  readonly path?: string;
  readonly contents: string | null;
  readonly threadId?: ThreadId | null;
}

const report = vi.fn<(selection: ReturnType<typeof useFileCommentSelection>) => void>();
const comments = () => report.mock.lastCall![0];

function Viewer(props: FileProps) {
  const path = props.path ?? "src/a.ts";
  const selection = useFileCommentSelection({
    environmentId,
    threadId: props.threadId === undefined ? threadId : props.threadId,
    path,
    contents: props.contents,
  });
  report(selection);
  return (
    <SourceFileSurface
      contents={props.contents ?? ""}
      path={path}
      initialLine={1}
      selectedLines={selection.selectedLines}
      onPressLine={selection.available ? selection.pressLine : undefined}
      onLongPressLine={selection.available ? selection.startRange : undefined}
      longPressLabel="Comment on lines"
    />
  );
}

async function open(file: FileProps) {
  const element = document.createElement("div");
  const root = createRoot(element);
  const show = (node: ReactNode) => act(async () => root.render(node));
  await show(<Viewer {...file} />);
  const rows = () => [...element.querySelectorAll("button")];
  return {
    element,
    rows,
    show: (next: FileProps) => show(<Viewer {...next} />),
    tap: (line: number) => act(async () => rows()[line - 1]!.click()),
    hold: (line: number) =>
      act(async () => {
        rows()[line - 1]!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
      }),
    run: (action: () => void) => act(async () => action()),
    /** Writes the comment in the real sheet and returns what lands in the draft. */
    comment: async (text: string) => {
      expect(fixture.navigate).toHaveBeenCalledWith("ThreadReviewComment", {
        environmentId,
        threadId,
      });
      const sheet = document.createElement("div");
      const sheetRoot = createRoot(sheet);
      await act(async () =>
        sheetRoot.render(
          <ReviewCommentComposerSheet route={{ params: { environmentId, threadId } } as never} />,
        ),
      );
      const preview = sheet.textContent;
      await act(async () => (fixture.input as TextInputProps).onChangeText?.(text));
      await act(async () =>
        [...sheet.querySelectorAll("button")]
          .find((button) => button.textContent === "Comment")!
          .click(),
      );
      await act(async () => sheetRoot.unmount());
      return { preview, record: (fixture.draft as Draft).context!.records[0]! };
    },
    [Symbol.dispose]: () => act(() => root.unmount()),
  };
}

const highlighted = (element: HTMLElement) =>
  [...element.querySelectorAll("button")].flatMap((row, index) =>
    row.getAttribute("aria-pressed") === "true" ? [index + 1] : [],
  );

beforeEach(() => {
  fixture.navigate.mockClear();
  fixture.draft = { text: "" };
  fixture.nativeAvailable = false;
  clearReviewCommentTarget();
});

describe("commenting on lines of an open file", () => {
  it("opens the comment sheet for a tapped line and sends the record web sends", async () => {
    using file = await open({ contents: "one\r\n```\r\n</review_comment>\r\nfour" });
    await file.tap(2);
    const { preview, record } = await file.comment("  Why? ");

    expect(preview).toContain("Line 2");
    expect(record).toEqual({
      version: 1,
      kind: "review-comment",
      contextId: "comment-1",
      label: "a.ts L2",
      sectionId: "file:src/a.ts",
      sectionTitle: "File comment",
      filePath: "src/a.ts",
      startIndex: 1,
      endIndex: 1,
      rangeLabel: "L2",
      text: "Why?",
      diff: "```\r",
      fenceLanguage: "ts",
    });
  });

  it("comments on a range held first and tapped last, in either direction", async () => {
    using file = await open({ contents: "one\ntwo\nthree\nfour" });
    await file.hold(4);
    expect(highlighted(file.element)).toEqual([4]);
    expect(comments().action).toEqual({ title: "Select range end", onOpenComment: null });

    await file.tap(2);
    expect(fixture.navigate).not.toHaveBeenCalled();
    expect(highlighted(file.element)).toEqual([2, 3, 4]);
    expect(comments().action?.title).toBe("Comment on 2 to 4");

    await file.run(() => comments().action?.onOpenComment?.());
    const { record } = await file.comment("Range");
    expect(record).toMatchObject({
      label: "a.ts L2 to L4",
      startIndex: 1,
      endIndex: 3,
      rangeLabel: "L2 to L4",
      diff: "two\nthree\nfour",
    });
    await file.show({ contents: "one\ntwo\nthree\nfour" });
    expect(comments().action).toBeNull();
  });

  it("starts a range from the menu, for phones where holding selects text", async () => {
    using file = await open({ contents: "one\ntwo\nthree" });
    await file.run(() => comments().start());
    expect(comments().action).toEqual({ title: "Select range start", onOpenComment: null });
    await file.tap(1);
    await file.tap(2);
    expect(comments().action?.title).toBe("Comment on 1 to 2");
    expect(fixture.navigate).not.toHaveBeenCalled();

    await file.run(() => comments().clear());
    expect(comments().action).toBeNull();
    await file.run(() => comments().start());
    await file.run(() => comments().clear());
    await file.tap(3);
    expect(fixture.navigate).toHaveBeenCalledOnce();
  });

  it("drops the selection when the file changes or another one opens", async () => {
    using file = await open({ contents: "one\ntwo" });
    await file.hold(1);
    await file.show({ contents: "zero\none\ntwo" });
    expect(comments().selectedLines).toBeNull();

    await file.hold(1);
    await file.show({ contents: "zero\none\ntwo", path: "src/b.ts" });
    expect(comments().selectedLines).toBeNull();
  });

  it.each([
    ["the lines are not shown", { contents: null }],
    ["the file belongs to no thread", { contents: "one", threadId: null }],
    ["a lone carriage return breaks lines web does not", { contents: "one\rtwo\nthree" }],
  ])("offers no comments when %s", async (_reason, props) => {
    using file = await open(props);
    expect(comments().available).toBe(false);
    expect(file.rows()).toEqual([]);
  });

  it("counts only this file's comments", async () => {
    using file = await open({ contents: "one\ntwo" });
    expect(comments().count).toBe(0);
    await file.tap(1);
    await file.comment("First");
    await file.show({ contents: "one\ntwo", path: "src/b.ts" });
    expect(comments().count).toBe(0);
    await file.show({ contents: "one\ntwo" });
    expect(comments().count).toBe(1);
  });

  it("leaves Review's diff and comment count alone, even for the same file and line", async () => {
    using file = await open({ contents: "one\ntwo" });
    await file.tap(1);
    await file.comment("In the file");
    const fileDraft = fixture.draft as Draft;
    const selectedSection = {
      id: "turn:1",
      title: "Turn 1",
      diff: "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,2 +1,2 @@\n-zero\n+one\n two\n",
    } as ReviewSectionItem;
    const reviewed = vi.fn<(data: ReturnType<typeof useReviewDiffData>) => void>();
    function Review(props: { readonly draft: Draft }) {
      reviewed(
        useReviewDiffData({
          threadKey: "thread",
          environmentId,
          selectedSection,
          draftMessage: props.draft.text,
          draftContext: props.draft.context,
          repositoryFilter: null,
        } as Parameters<typeof useReviewDiffData>[0]),
      );
      return null;
    }
    const shown = async (draft: Draft) => {
      const root = createRoot(document.createElement("div"));
      await act(async () => root.render(<Review draft={draft} />));
      const { nativeReviewDiffData, pendingReviewCommentCount } = reviewed.mock.lastCall![0];
      await act(async () => root.unmount());
      return {
        lines: nativeReviewDiffData.rows.filter((row) => row.kind === "line").length,
        comments: nativeReviewDiffData.rows.flatMap((row) => row.commentText ?? []),
        count: pendingReviewCommentCount,
      };
    };
    expect(await shown(fileDraft)).toEqual({ lines: 3, comments: [], count: 0 });

    const inReview = `<review_comment sectionId="turn:1" filePath="src/a.ts" startIndex="1" endIndex="1">In Review</review_comment>`;
    expect(await shown({ ...fileDraft, text: `${fileDraft.text}\n${inReview}` })).toEqual({
      lines: 3,
      comments: ["In Review"],
      count: 1,
    });
  });

  it("shortens a huge range like web does and does not draw all of it", async () => {
    const contents = Array.from({ length: 500 }, (_, index) =>
      `line ${index + 1}`.padEnd(80, "."),
    ).join("\n");
    using file = await open({ contents });
    await file.hold(1);
    await file.tap(500);
    await file.run(() => comments().action?.onOpenComment?.());
    const { preview, record } = await file.comment("Long");
    expect(preview).toContain("Lines 1-500");
    expect(preview).toContain("line 200.");
    expect(preview).not.toContain("line 201");
    const { diff } = record as ReviewCommentContextRecord;
    expect(diff).toHaveLength(COMPOSER_CONTEXT_REVIEW_DIFF_MAX_CHARS);
    expect(diff.endsWith("\n… truncated …")).toBe(true);
  });
});

describe("numbered rows", () => {
  it("tells screen readers what tapping and holding a line do", async () => {
    using file = await open({ contents: "one\ntwo" });
    const row = file.rows()[1]!;
    expect(row.getAttribute("aria-description")).toBe("Adds a comment on this line");
    expect(row.dataset["actions"]).toBe("Comment on lines");
  });

  it("does the same through the native view", async () => {
    fixture.nativeAvailable = true;
    using file = await open({ contents: "one\ntwo\nthree" });
    const native = () => fixture.native as NativeReviewDiffViewProps;
    const press = (gesture: "tap" | "longPress", newLineNumber: number) =>
      file.run(() =>
        native().onPressLine?.({ nativeEvent: { gesture, newLineNumber } } as NativeSyntheticEvent<{
          readonly gesture: "tap" | "longPress";
          readonly newLineNumber: number;
        }>),
      );
    expect(native().selectedRowIdsJson).toBe('["source-line:0"]');
    await press("longPress", 2);
    await press("tap", 3);
    expect(native().selectedRowIdsJson).toBe('["source-line:1","source-line:2"]');
    await file.run(() => comments().clear());
    await press("tap", 3);
    expect(fixture.navigate).toHaveBeenCalledOnce();
  });
});
