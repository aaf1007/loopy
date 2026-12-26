import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vite-plus/test";

type Press = { readonly onPress: () => void };

const state = vi.hoisted(() => ({
  rows: [] as Press[],
  icons: [] as Array<Press & { accessibilityLabel: string }>,
  actions: undefined as ReadonlyArray<Press & { disabled: boolean }> | undefined,
  changeText: (_text: string) => {},
  dispatched: [] as unknown[],
  submit: undefined as { readonly disabled: boolean } | undefined,
  pickMedia: (_source: unknown): unknown => undefined,
  pickImages: vi.fn(),
  alert: vi.fn(),
}));

vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => children,
  ScrollView: ({ children }: { children: ReactNode }) => children,
  useWindowDimensions: () => ({ width: 390 }),
}));
vi.mock("@legendapp/list/react-native", () => ({
  LegendList: (props: { data: unknown[]; renderItem: (row: { item: unknown }) => ReactNode }) =>
    props.data.map((item) => props.renderItem({ item })),
}));
vi.mock("@react-navigation/native", () => ({
  StackActions: { replace: (name: string, params: unknown) => ({ name, params }) },
  useNavigation: () => ({
    goBack: () => {},
    dispatch: (action: unknown) => state.dispatched.push(action),
  }),
}));
vi.mock("expo-paste-input", () => ({
  TextInputWrapper: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../native/NativeScrollViewMarker", () => ({ NativeScrollView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: () => null,
  AppTextInput: (props: { onChangeText: (text: string) => void }) => {
    state.changeText = props.onChangeText;
    return null;
  },
}));
vi.mock("../../components/ui/PaneListItem", () => ({
  PaneListItem: (row: Press) => {
    state.rows.push(row);
    return null;
  },
}));
vi.mock("../../components/ui/IconButton", () => ({
  IconButton: (icon: Press & { accessibilityLabel: string }) => {
    state.icons.push(icon);
    return null;
  },
}));
vi.mock("../../components/ui/SheetHeader", () => ({
  SheetHeader: (props: { actions: typeof state.actions }) => {
    state.actions = props.actions;
    return null;
  },
}));
vi.mock("../../components/ui/KeyboardSheetBody", () => ({
  KeyboardSheetBody: ({ children, toolbar }: { children: ReactNode; toolbar: ReactNode }) => (
    <>
      {children}
      {toolbar}
    </>
  ),
}));
vi.mock("../../components/ui/ControlPill", () => ({
  ControlPill: (props: { disabled: boolean }) => {
    state.submit = props;
    return null;
  },
}));
vi.mock("../threads/ComposerAttachmentButton", () => ({
  ComposerAttachmentButton: (props: { onPickMedia: typeof state.pickMedia }) => {
    state.pickMedia = props.onPickMedia;
    return null;
  },
}));
vi.mock("../../components/ui/Dialog", () => ({ alert: state.alert }));
vi.mock("../../components/ui/FilePreviewModal", () => ({ FilePreviewModal: () => null }));
vi.mock("../../components/ComposerAttachmentStrip", () => ({
  ComposerAttachmentStrip: () => null,
}));
vi.mock("../../lib/composerImages", () => ({ pickComposerImages: state.pickImages }));
vi.mock("../../lib/uuid", () => ({ uuidv4: () => "uuid" }));
vi.mock("../../lib/useNativePaste", () => ({ useNativePaste: () => () => {} }));
vi.mock("../../state/use-composer-drafts", () => ({
  scheduleUnusedComposerAttachmentCleanup: () => {},
}));
vi.mock("../../state/use-thread-composer-state", () => ({}));
vi.mock("../settings/appearance/useAppearanceCodeSurface", () => ({
  useAppearanceCodeSurface: () => ({ codeSurface: { rowHeight: 20, fontSize: 12 } }),
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "light" }),
}));
vi.mock("./reviewDiffRendering", () => ({
  changeTone: () => "",
  DiffTokenText: () => null,
  ReviewChangeBar: () => null,
}));
vi.mock("./highlightReviewSelectedLines", () => ({ highlightReviewSelectedLines: () => ({}) }));

import { ReviewCommentComposerSheet } from "./ReviewCommentComposerSheet";
import { reviewCommentSelectionScope, setReviewCommentTarget } from "./reviewCommentSelection";
import { ReviewFileList } from "./ReviewFileList";
import type { ReviewRenderableLineRow } from "./reviewModel";

async function render(element: ReactNode) {
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(element));
  return { [Symbol.asyncDispose]: () => act(async () => root.unmount()) };
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  state.rows = [];
  state.icons = [];
  state.actions = undefined;
  state.dispatched = [];
});

it("lists changed files to jump to, and opens the ones that still exist", async () => {
  const selected: Array<string | null> = [];
  const opened: string[] = [];
  const file = (path: string, changeType: "change" | "deleted") =>
    ({ id: `id:${path}`, path, changeType, additions: 1, deletions: 1 }) as const;
  await using _screen = await render(
    <ReviewFileList
      files={[file("src/kept.ts", "change"), file("src/gone.ts", "deleted")]}
      selectedFileId={null}
      onSelectFile={(id) => selected.push(id)}
      onOpenFile={(path) => opened.push(path)}
    />,
  );
  for (const row of state.rows) row.onPress();
  expect(selected).toEqual(["id:src/kept.ts", "id:src/gone.ts"]);
  for (const icon of state.icons) icon.onPress();
  expect(opened).toEqual(["src/kept.ts"]);
});

async function openCommentSheet() {
  const line = (
    id: string,
    change: ReviewRenderableLineRow["change"],
    newLineNumber: number | null,
  ) =>
    ({
      kind: "line",
      id,
      change,
      content: id,
      oldLineNumber: null,
      newLineNumber,
    }) as ReviewRenderableLineRow;
  setReviewCommentTarget(reviewCommentSelectionScope(1, "thread", { id: "turn:1", content: "" })!, {
    sectionId: "turn:1",
    sectionTitle: "Turn 1",
    filePath: "web/src/a.ts",
    lines: [line("old", "delete", null), line("new", "add", 12)],
    startIndex: 0,
    endIndex: 1,
  });
  return render(
    <ReviewCommentComposerSheet
      route={{
        params: {
          environmentId: EnvironmentId.make("env"),
          threadId: ThreadId.make("thread"),
          viewerPath: "src/a.ts",
        },
      }}
    />,
  );
}

it("opens a commented line in the file viewer until something is written", async () => {
  await using _screen = await openCommentSheet();
  await act(async () => state.changeText("Rename this"));
  expect(state.actions?.[0]?.disabled).toBe(true);
  await act(async () => state.changeText(""));
  expect(state.actions?.[0]?.disabled).toBe(false);
  await act(async () => state.actions?.[0]?.onPress());
  expect(state.dispatched).toEqual([
    {
      name: "ThreadFile",
      params: { environmentId: "env", threadId: "thread", path: ["src", "a.ts"], line: "12" },
    },
  ]);
});

it("holds the comment while a photo is taken, and says when the camera fails", async () => {
  const photo = Promise.withResolvers<{ images: []; error: string }>();
  state.pickImages.mockReturnValue(photo.promise);
  await using _screen = await openCommentSheet();
  await act(async () => state.changeText("Rename this"));
  expect(state.submit?.disabled).toBe(false);

  const source = { takePhoto: async () => null };
  await act(async () => void state.pickMedia(source));
  expect(state.pickImages).toHaveBeenCalledWith({ source, existingCount: 0 });
  expect(state.submit?.disabled).toBe(true);
  await act(async () => state.changeText(""));
  expect(state.actions?.[0]?.disabled).toBe(true);
  await act(async () => state.changeText("Rename this"));

  await act(async () => photo.resolve({ images: [], error: "Could not open the camera." }));
  expect(state.alert.mock.lastCall).toContain("Could not open the camera.");
  expect(state.submit?.disabled).toBe(false);
});
