import { useAtomValue } from "@effect/atom-react";
import {
  parseDiffFromFile,
  VirtualizedFile,
  VirtualizedFileDiff,
  type FileContents,
  type FileDiffContentsLoader,
  type FileDiffMetadata,
  type ScrollRequestResult,
} from "@pierre/diffs";
import {
  Editor,
  type EditorFactory,
  type EditorInitialState,
  type EditorType,
  type EditorViewState,
  type TextDocument,
} from "@pierre/diffs/edit";
import { EditProvider, File, FileDiff, Virtualizer } from "@pierre/diffs/react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { T, useGT } from "gt-react";
import { use, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { useRenderedAppearance } from "~/hooks/useTheme";
import { useStableCallback } from "~/hooks/useStableCallback";
import { DIFF_SURFACE_THEME_UNSAFE_CSS, resolveDiffThemeName } from "~/lib/diffRendering";
import { PREFERRED_HIGHLIGHTER } from "~/lib/syntaxHighlighting";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { projectEnvironment } from "~/state/projects";
import { useDebouncedValue } from "~/state/queries";
import {
  changeFileSaveSession,
  flushFileSaveSession,
  resolveFileSaveFailure,
  useFileSaveSession,
  type FileSaveTarget,
} from "../files/fileSaveSessions";
import { FILE_EDITOR_UNSAFE_CSS } from "../files/fileSurfaceChrome";
import {
  getUnsavedProjectFileQueryData,
  optimisticFileAtom,
  setProjectFileQueryData,
} from "../files/projectFilesQueryState";
import { Button } from "../ui/button";
import { DiffEditorControls } from "./DiffEditorControls";

async function readWorkingFile({ environmentId, cwd, relativePath }: FileSaveTarget) {
  const result = await runAtomCommand(appAtomRegistry, projectEnvironment.readFileForEdit, {
    environmentId,
    input: { cwd, relativePath, forEdit: true },
  });
  if (result._tag !== "Success" || result.value.truncated || !result.value.revision) return null;
  return { contents: result.value.contents, revision: result.value.revision };
}

export async function loadDiffEditor(
  target: FileSaveTarget,
  mode: "file" | "diff",
  comparison?: { file: FileDiffMetadata; load: FileDiffContentsLoader },
) {
  const [disk, pair] = await Promise.all([
    readWorkingFile(target),
    comparison?.load(comparison.file).catch(() => null),
  ]);
  if (!disk || pair === null) return null;
  const file = comparison?.file;
  const name = file?.name ?? target.relativePath;
  const draft = getUnsavedProjectFileQueryData(
    target.environmentId,
    target.cwd,
    target.relativePath,
  );
  // A review patch can omit context or use Git's filtered contents. Only edit a complete workspace read.
  const original =
    file?.type === "new"
      ? null
      : (pair?.oldFile ?? {
          name: file?.prevName ?? name,
          contents: pair?.newFile.contents ?? disk.contents,
        });
  return {
    mode,
    target: { ...target, revision: draft?.revision ?? disk.revision },
    original,
    file: { name, contents: draft?.contents ?? disk.contents },
  };
}

type LoadedFile = NonNullable<Awaited<ReturnType<typeof loadDiffEditor>>>;
interface EditorProps {
  readonly split: boolean;
  readonly wrap: boolean;
  readonly line: number | undefined;
  /** The panel header, while it has room for the controls. They take their own row without it. */
  readonly toolbar: HTMLElement | null;
  /** Whether the whole file is on screen, rather than a comparison. */
  readonly onFullFileChange: (fullFile: boolean) => void;
  readonly onDone: () => void;
}

export default function DiffEditor({
  load,
  ...props
}: EditorProps & { load: ReturnType<typeof loadDiffEditor> }) {
  const source = use(load);
  if (!source)
    return (
      <div className="flex flex-1 items-center justify-center gap-2 p-3 text-xs text-muted-foreground">
        <T>Could not open this file for editing. Refresh the diff and try again.</T>
        <Button size="xs" variant="outline" onClick={props.onDone}>
          <T>Done</T>
        </Button>
      </div>
    );
  return <WorkingFileEditor {...props} source={source} />;
}

const editorCss =
  DIFF_SURFACE_THEME_UNSAFE_CSS +
  `
[data-column-number][data-change="added"] { box-shadow: inset 3px 0 var(--color-emerald-500); }
[data-column-number][data-change="modified"] { box-shadow: inset 3px 0 var(--color-blue-500); }
[data-column-number][data-change="removed"] { box-shadow: inset 3px -2px var(--color-red-500); }
`;

function changeMarkers(original: FileContents | null, file: FileContents) {
  const markers = new Map<number, string>();
  const diff = parseDiffFromFile(original, file);
  for (const hunk of diff.hunks) {
    for (const block of hunk.hunkContent) {
      if (block.type !== "change") continue;
      if (!block.additions) markers.set(Math.max(1, block.additionLineIndex), "removed");
      for (let index = 0; index < block.additions; index++) {
        markers.set(block.additionLineIndex + index + 1, block.deletions ? "modified" : "added");
      }
    }
  }
  return markers;
}

/** The working copy's lines on screen. Deleted rows carry line numbers of the original file. */
function visibleLines(surface: HTMLElement) {
  const root = surface.querySelector("diffs-container")?.shadowRoot;
  const { top, bottom } = surface.getBoundingClientRect();
  const lines = [...(root?.querySelectorAll<HTMLElement>("[data-line]") ?? [])].flatMap((row) => {
    if (row.dataset.lineType === "change-deletion" || row.closest("[data-deletions]")) return [];
    const box = row.getBoundingClientRect();
    return box.bottom > top + 1 && box.top < bottom - 1 ? [Number(row.dataset.line)] : [];
  });
  return { first: lines[0] ?? 1, last: lines.at(-1) ?? 1 };
}

function caretLineOf({ selections }: EditorViewState) {
  const caret = selections?.at(-1);
  return caret && (caret.direction < 0 ? caret.start : caret.end).line + 1;
}

/** Where a view was, by line: Diff and File lay the same lines out at different heights. */
interface Place {
  readonly topLine: number;
  /** Set only while the caret is on screen. */
  readonly caretLine: number | undefined;
}

const fileEditorCss = editorCss + FILE_EDITOR_UNSAFE_CSS;

function WorkingFileEditor({
  source,
  line,
  split,
  wrap,
  toolbar,
  onFullFileChange,
  onDone,
}: EditorProps & { source: LoadedFile }) {
  const gt = useGT();
  const theme = useRenderedAppearance();
  const { target, original } = source;
  const { environmentId, cwd, relativePath } = target;
  const [view, setView] = useState({ mode: source.mode, file: source.file });
  const [comparison, setComparison] = useState<Awaited<ReturnType<typeof readWorkingFile>>>(null);
  const [compareFailed, setCompareFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const closing = useRef(false);
  const overlay = useAtomValue(optimisticFileAtom(environmentId, cwd, relativePath));
  const failure = overlay && !overlay.saved ? overlay.saveFailure : undefined;
  const onPending = useStableCallback((_path: string, saving: boolean) => {
    setPending(saving);
    if (!saving && closing.current) onDone();
  });
  useFileSaveSession(target, onPending);

  const attached = useRef<Pick<
    Editor<EditorType>,
    "getEditState" | "getViewState" | "getText"
  > | null>(null);
  const surface = useRef<HTMLDivElement>(null);
  const transfer = useRef<{
    document: TextDocument<EditorType, undefined>;
    state: EditorViewState;
    place: Place;
  } | null>(null);
  const restored = useRef<{
    place: Place;
    caret: number | undefined;
    first?: number;
  } | null>(null);
  const restorePlace = (instance: unknown, place: Place, state: EditorViewState) => {
    restored.current = null;
    if (!(instance instanceof VirtualizedFile || instance instanceof VirtualizedFileDiff)) return;
    const { topLine, caretLine } = place;
    const caret = caretLineOf(state);
    // Restoring the selection asks to scroll to the caret, even one that was off screen.
    instance.cancelScroll();
    instance.setCodeScrollLeft(state.view?.scrollLeft ?? 0);
    restored.current = { place, caret };
    const settle = (result: ScrollRequestResult) => {
      restored.current =
        result === "settled" && surface.current
          ? { place, caret, first: visibleLines(surface.current).first }
          : null;
    };
    const revealCaret = (result: ScrollRequestResult) => {
      if (result === "settled" && caretLine !== undefined)
        instance.scrollToLine(caretLine, "nearest", settle);
      else settle(result);
    };
    if (topLine <= 1) {
      revealCaret("settled");
      return;
    }
    const target =
      instance instanceof VirtualizedFileDiff
        ? (instance.getNearestRenderableLine(topLine, "down") ??
          instance.getNearestRenderableLine(topLine, "up") ??
          topLine)
        : topLine;
    instance.scrollToLine(target, "start", revealCaret);
  };
  const createEditor: EditorFactory<undefined, undefined> = (type, options) => {
    const previous = transfer.current;
    // Both surfaces use the same document with no line annotations. Only the diff layout is view-specific.
    const initialState = previous
      ? ({ type, document: previous.document } as EditorInitialState<typeof type, undefined>)
      : undefined;
    return new Editor(type, {
      ...options,
      ...(initialState ? { initialState } : {}),
      onAttach: (editor, instance) => {
        options.onAttach?.(editor, instance);
        attached.current = editor;
        if (!previous) {
          editor.focus({ lineNumber: line ?? "first-visible" });
          return;
        }
        // Focus waits for the caret's row once there is a selection, and that row can be off screen.
        editor.focus({ preventScroll: true });
        if (previous.state.selections?.length) {
          editor.setSelections(
            previous.state.selections.map((selection) => ({
              ...selection,
              direction:
                selection.direction < 0 ? "backward" : selection.direction > 0 ? "forward" : "none",
            })),
          );
        }
        restorePlace(instance, previous.place, previous.state);
      },
    });
  };
  const changeView = (mode: string) => {
    if ((mode !== "diff" && mode !== "file") || mode === view.mode) return;
    const editor = attached.current;
    const document = editor?.getEditState()?.document;
    if (!editor || !document || !surface.current) return;
    const state = editor.getViewState();
    const caret = caretLineOf(state);
    const { first, last } = visibleLines(surface.current);
    const arrived = restored.current;
    // Diff can only land near a line it collapses, so an untouched view returns to where it came from.
    const untouched = arrived?.caret === caret && (arrived?.first ?? first) === first;
    transfer.current = {
      document,
      state,
      place:
        arrived && untouched
          ? arrived.place
          : {
              topLine: first,
              caretLine: caret !== undefined && caret >= first && caret <= last ? caret : undefined,
            },
    };
    setView({ mode, file: { name: source.file.name, contents: editor.getText() } });
    onFullFileChange(mode === "file");
  };
  const [latest, setLatest] = useState(source.file.contents);
  // The Files tab can edit the same draft while this panel is in the background.
  if (overlay && overlay.data.contents !== latest) {
    setLatest(overlay.data.contents);
    setView({ mode: view.mode, file: { name: source.file.name, contents: overlay.data.contents } });
  }
  const edit = ({ file }: { file: FileContents }) => {
    if (file.contents === latest) return;
    setLatest(file.contents);
    setProjectFileQueryData(environmentId, cwd, relativePath, file.contents, target.revision);
    changeFileSaveSession(target, file.contents);
  };
  const showComparison = (disk: typeof comparison) => {
    setComparison(disk);
    onFullFileChange(!disk && view.mode === "file");
  };
  const options = {
    disableFileHeader: true,
    useTokenTransformer: true,
    overflow: wrap ? ("wrap" as const) : ("scroll" as const),
    theme: resolveDiffThemeName(theme),
    themeType: theme,
    preferredHighlighter: PREFERRED_HIGHLIGHTER,
    unsafeCSS: DIFF_SURFACE_THEME_UNSAFE_CSS,
  };
  // A clean file has no diff rows for Pierre to attach an editor to.
  const diff =
    view.mode === "diff" && view.file.contents !== (original?.contents ?? "")
      ? parseDiffFromFile(original, view.file)
      : null;
  const markedContents = useDebouncedValue(diff ? null : latest, 300);
  const markers =
    markedContents === null
      ? null
      : changeMarkers(original, { name: view.file.name, contents: markedContents });
  const markGutter = (node: HTMLElement) => {
    for (const cell of node.shadowRoot?.querySelectorAll<HTMLElement>("[data-column-number]") ??
      []) {
      const kind = markers?.get(Number(cell.dataset.columnNumber));
      if (kind) cell.dataset.change = kind;
      else delete cell.dataset.change;
    }
  };
  const compare = async () => {
    closing.current = false;
    const disk = await readWorkingFile(target);
    setCompareFailed(!disk);
    if (disk) showComparison(disk);
  };
  const close = () => {
    if (comparison) showComparison(null);
    else if (pending && !failure) {
      closing.current = true;
      flushFileSaveSession(target);
    } else onDone();
  };

  const controls = (
    <DiffEditorControls
      inHeader={toolbar !== null}
      path={source.file.name}
      mode={comparison ? null : view.mode}
      onModeChange={changeView}
      onClose={close}
      status={failure ? gt("Not saved") : pending ? gt("Saving…") : gt("Saved")}
    />
  );

  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background"
      onKeyDownCapture={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing)
          return;
        // Pierre consumes Escape for selection cleanup. Leave it to the find panel when open.
        if (
          event.nativeEvent
            .composedPath()
            .some(
              (node) =>
                node instanceof HTMLElement && node.matches("input, textarea, [data-search-panel]"),
            )
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
    >
      {toolbar ? createPortal(controls, toolbar) : controls}
      {failure && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/40 px-3 py-2 text-xs"
        >
          {failure === "conflict" ? (
            <>
              <span className="flex-1">
                {compareFailed
                  ? gt("Could not read the file.")
                  : comparison
                    ? gt("Disk vs. your draft")
                    : gt("File changed on disk. Autosave paused.")}
              </span>
              {comparison ? (
                <>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => {
                      resolveFileSaveFailure(target, "reload", comparison.revision);
                      onDone();
                    }}
                  >
                    <T>Reload from disk</T>
                  </Button>
                  <Button
                    size="xs"
                    onClick={() => {
                      resolveFileSaveFailure(target, "retry", comparison.revision);
                      showComparison(null);
                    }}
                  >
                    <T>Keep mine</T>
                  </Button>
                </>
              ) : (
                <Button size="xs" variant="outline" onClick={compare}>
                  <T>Compare changes</T>
                </Button>
              )}
            </>
          ) : (
            <>
              <T>Could not save file.</T>
              <Button
                size="xs"
                variant="outline"
                onClick={() => resolveFileSaveFailure(target, "retry")}
              >
                <T>Retry</T>
              </Button>
            </>
          )}
        </div>
      )}
      {comparison && (
        <Virtualizer className="file-preview-virtualizer min-h-0 flex-1 overflow-auto">
          <FileDiff
            fileDiff={parseDiffFromFile(
              { name: view.file.name, contents: comparison.contents },
              { name: view.file.name, contents: latest },
            )}
            options={{ ...options, diffStyle: split ? "split" : "unified" }}
          />
        </Virtualizer>
      )}
      <div ref={surface} className={comparison ? "hidden" : "flex min-h-0 flex-1"}>
        <EditProvider createEditor={createEditor}>
          <Virtualizer
            key={view.mode}
            className="file-preview-virtualizer min-h-0 flex-1 overflow-auto"
          >
            {diff ? (
              <FileDiff
                edit
                fileDiff={diff}
                options={{
                  ...options,
                  diffStyle: split ? "split" : "unified",
                }}
                onEditChange={edit}
              />
            ) : (
              <File
                edit
                file={view.file}
                options={{ ...options, unsafeCSS: fileEditorCss, onPostRender: markGutter }}
                onEditChange={edit}
              />
            )}
          </Virtualizer>
        </EditProvider>
      </div>
    </div>
  );
}
