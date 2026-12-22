import { useAtomValue } from "@effect/atom-react";
import { parseDiffFromFile } from "@pierre/diffs";
import { Editor, type EditorFactory } from "@pierre/diffs/edit";
import { EditProvider, File, FileDiff, Virtualizer } from "@pierre/diffs/react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthFilesystemWriteScope,
  ProjectWriteFileError,
  type ProjectReadFileResult,
} from "@t3tools/contracts";
import { useBlocker } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { LinkIcon, PencilIcon } from "lucide-react";
import { use, useRef, useState } from "react";
import { requestConfirmDialog } from "~/confirmDialog";
import { useRenderedAppearance } from "~/hooks/useTheme";
import { resolveDiffThemeName } from "~/lib/diffRendering";
import { PREFERRED_HIGHLIGHTER } from "~/lib/syntaxHighlighting";
import { projectEnvironment } from "~/state/projects";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { closeFindIntoCode } from "../files/closeFindIntoCode";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPopup, DialogTitle } from "../ui/dialog";
import type { StudioSourceTarget } from "./StudioSource";
import { sourceName } from "./studio.logic";

const createEditor: EditorFactory<undefined, undefined> = (type, options, key) =>
  new Editor(type, options, key);
const isWriteError = Schema.is(ProjectWriteFileError);

type Props = {
  target: StudioSourceTarget;
  path: string;
  load: Promise<ProjectReadFileResult | null>;
  close: () => void;
  retry: () => void;
  link: (() => void) | null;
  canRead: boolean;
  readOnly: boolean;
};

export default function StudioSourceFile(props: Props) {
  const gt = useGT();
  const file = use(props.load);
  if (!file || file.truncated || file.exists === false) {
    return (
      <Dialog open onOpenChange={props.close}>
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>{gt("Could not read the file.")}</DialogTitle>
            <span className="font-mono text-xs wrap-anywhere">{props.path}</span>
            {file?.truncated && <p className="text-sm">{gt("This file is too large to edit.")}</p>}
            <Button
              variant="outline"
              disabled={!props.canRead || !props.target.live}
              onClick={props.retry}
            >
              {gt("Retry")}
            </Button>
          </DialogHeader>
        </DialogPopup>
      </Dialog>
    );
  }
  return <SourceEditor {...props} file={file} />;
}

function SourceEditor({
  target,
  path,
  close,
  file,
  link,
  canRead,
  readOnly,
}: Props & { file: ProjectReadFileResult }) {
  const gt = useGT();
  const theme = useRenderedAppearance();
  const { environmentId, cwd, live, destination } = target;
  const writable = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const overlay = useAtomValue(
    projectEnvironment.optimisticFile({ environmentId, cwd, relativePath: path }),
  );
  const pending = overlay && !overlay.saved;
  const read = useAtomCommand(projectEnvironment.readFileForEdit, { reportFailure: false });
  const write = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });
  const [base, setBase] = useState({ contents: file.contents, revision: file.revision });
  const [draft, setDraft] = useState(file.contents);
  const [mode, setMode] = useState<"preview" | "edit" | "review">("preview");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [saved, setSaved] = useState(false);
  const dirty = draft !== base.contents;
  const canWrite = !!base.revision && canRead && live && writable && !readOnly && !pending && !link;
  const editing = mode === "edit";
  const reviewing = mode === "review" && dirty;
  const leave = async () =>
    !busy &&
    (!dirty ||
      !!(await requestConfirmDialog(
        gt("Leave without saving? Your changes to this file are lost."),
        { variant: "destructive" },
      )));
  useBlocker({
    shouldBlockFn: async () => !(await leave()),
    enableBeforeUnload: () => dirty,
  });
  async function dismiss() {
    if (await leave()) close();
  }
  function reset(next: typeof base) {
    setDraft(next.contents);
    setBase(next);
    setConflict(false);
    setError("");
    setMode("preview");
  }
  async function save() {
    if (!canWrite || !base.revision || !reviewing || busy) return;
    setBusy(true);
    setError("");
    const result = await write({
      environmentId,
      input: { cwd, relativePath: path, contents: draft, expectedRevision: base.revision },
    });
    if (result._tag === "Success") {
      reset({ ...base, contents: draft, revision: result.value.revision });
      setSaved(true);
    } else {
      const failure = squashAtomCommandFailure(result);
      if (isWriteError(failure) && failure.failure === "file_changed") {
        const current = await read({
          environmentId,
          input: { cwd, relativePath: path, forEdit: true },
        });
        if (current._tag === "Success" && current.value.revision && !current.value.truncated) {
          setBase({ contents: current.value.contents, revision: current.value.revision });
          setConflict(true);
        } else setError(gt("Could not read the file."));
      } else setError(gt("Could not save file."));
    }
    setBusy(false);
  }
  const options = {
    disableFileHeader: true,
    overflow: "wrap" as const,
    theme: resolveDiffThemeName(theme),
    preferredHighlighter: PREFERRED_HIGHLIGHTER,
    themeType: theme,
  };
  return (
    <Dialog open onOpenChange={() => void dismiss()}>
      <DialogPopup
        className="h-[min(80dvh,48rem)] max-w-3xl"
        onKeyDownCapture={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
            event.preventDefault();
            event.stopPropagation();
            if (editing && dirty) setMode("review");
          }
        }}
      >
        <div className="shrink-0 border-b px-5 py-4 pr-12">
          <DialogTitle>{sourceName(path)}</DialogTitle>
          <p className="mt-1 line-clamp-2 text-xs wrap-anywhere text-muted-foreground">
            {destination} · {cwd}
          </p>
          <p className="mt-1 font-mono text-xs wrap-anywhere">{path}</p>
        </div>
        {pending && (
          <p role="alert" className="border-b p-3 text-sm">
            {gt("Finish saving this file in Files before editing it here.")}
          </p>
        )}
        {conflict && (
          <p role="alert" className="border-b bg-warning/10 p-3 text-sm">
            {gt("The file changed on disk. Review your draft against the latest version.")}
          </p>
        )}
        {error && (
          <p role="alert" className="p-3 text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex min-h-0 flex-1 flex-col bg-background">
          <EditProvider createEditor={createEditor}>
            <Virtualizer
              key={mode}
              className="file-preview-virtualizer min-h-0 flex-1 overflow-auto"
            >
              {reviewing ? (
                <FileDiff
                  fileDiff={parseDiffFromFile(
                    { name: path, contents: base.contents },
                    { name: path, contents: draft },
                  )}
                  options={{ ...options, diffStyle: "unified" }}
                />
              ) : (
                <SourceText
                  path={path}
                  text={draft}
                  editing={editing}
                  options={options}
                  onEdit={setDraft}
                />
              )}
            </Virtualizer>
          </EditProvider>
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t p-3">
          <span role="status" className="mr-auto text-xs text-muted-foreground">
            {busy
              ? gt("Saving…")
              : reviewing
                ? gt("Disk vs. your draft")
                : dirty
                  ? gt("Not saved")
                  : saved
                    ? gt("Saved")
                    : link
                      ? gt("Linking leaves the file unchanged.")
                      : !canWrite
                        ? gt("Read only")
                        : ""}
          </span>
          {link ? (
            <>
              <Button variant="outline" onClick={close}>
                {gt("Back")}
              </Button>
              <Button disabled={readOnly || !canRead || !live || !target.supported} onClick={link}>
                <LinkIcon />
                {gt("Link file")}
              </Button>
            </>
          ) : editing ? (
            <>
              <Button
                variant="outline"
                onClick={async () => {
                  if (await leave()) reset(base);
                }}
              >
                {gt("Cancel")}
              </Button>
              <Button disabled={!dirty} onClick={() => setMode("review")}>
                {gt("Review changes")}
              </Button>
            </>
          ) : reviewing ? (
            <>
              <Button variant="outline" disabled={busy} onClick={() => setMode("edit")}>
                {gt("Back")}
              </Button>
              {conflict && (
                <Button variant="outline" disabled={busy} onClick={() => reset(base)}>
                  {gt("Reload from disk")}
                </Button>
              )}
              <Button disabled={!canWrite || busy} onClick={() => void save()}>
                {conflict ? gt("Keep mine") : gt("Save file")}
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={close}>
                {gt("Done")}
              </Button>
              {canWrite && (
                <Button
                  onClick={() => {
                    setSaved(false);
                    setMode("edit");
                  }}
                >
                  <PencilIcon />
                  {gt("Edit file")}
                </Button>
              )}
            </>
          )}
        </div>
      </DialogPopup>
    </Dialog>
  );
}

// Pierre owns the live document. Replacing its input on each edit resets the caret and undo stack.
function SourceText({
  path,
  text,
  editing,
  options,
  onEdit,
}: {
  path: string;
  text: string;
  editing: boolean;
  options: NonNullable<React.ComponentProps<typeof File>["options"]>;
  onEdit: (contents: string) => void;
}) {
  const [initial] = useState({ name: path, contents: text });
  const attached = useRef<Editor<"file", unknown, unknown> | null>(null);
  return (
    <div
      className="contents"
      onClickCapture={(event) => closeFindIntoCode(event, attached.current)}
      onKeyDownCapture={(event) => closeFindIntoCode(event, attached.current)}
    >
      <File
        file={initial}
        edit={editing}
        options={options}
        editorOptions={{
          onAttach: (editor) => {
            attached.current = editor;
            editor.focus({ lineNumber: 1 });
          },
        }}
        onEditChange={({ file }) => onEdit(file.contents)}
      />
    </div>
  );
}
