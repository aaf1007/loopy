import { parseDiffFromFile, type FileContents } from "@pierre/diffs";
import { Editor, type EditorFactory } from "@pierre/diffs/edit";
import { EditProvider, File, FileDiff } from "@pierre/diffs/react";
import { T, useGT } from "gt-react";
import { FileDiffIcon, GitBranchIcon } from "lucide-react";
import { useState } from "react";
import { useRenderedAppearance } from "~/hooks/useTheme";
import { DIFF_SURFACE_THEME_UNSAFE_CSS, resolveDiffThemeName } from "~/lib/diffRendering";
import { PREFERRED_HIGHLIGHTER } from "~/lib/syntaxHighlighting";
import { cn } from "~/lib/utils";
import { ThreadDetailsControl } from "../chat/ThreadDetailsControl";
import { DiffEditorControls, EditDiffButton } from "../diffs/DiffEditorControls";
import { ProjectMonogram } from "../ProjectMonogram";
import type { PreviewExampleProps } from "./PreviewGuide";
import { PreviewConversation } from "./PreviewWorktrees";

const task = {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- Sample thread name.
  title: "Add a free shipping threshold",
  prompt: "Make shipping free on orders of $50 or more. Run the checkout tests.",
  response:
    "Orders of **$50 or more** now ship free. Smaller orders still cost **$5** to ship.\n\nAll three tests passed, including the exact $50 boundary.",
};
const original = {
  name: "shipping.ts",
  contents: "export function shippingCost(subtotal: number) {\n  return 5;\n}\n",
};
const initial = original.contents.replace(
  "  return 5;",
  "  if (subtotal >= 50) return 0;\n  return 5;",
);
const simplified = original.contents.replace("return 5;", "return subtotal >= 50 ? 0 : 5;");
const createEditor: EditorFactory<undefined, undefined> = (type, options) =>
  new Editor(type, options);

function SampleFile({
  contents,
  mode,
  onChange,
  onEdit,
}: {
  contents: string;
  mode: "file" | "diff" | "review";
  onChange: (contents: string) => void;
  onEdit: () => void;
}) {
  // Each view starts from the previous draft. Feeding edits back to Pierre would reset its caret.
  const [file] = useState({ name: original.name, contents });
  const theme = useRenderedAppearance();
  const options = {
    theme: resolveDiffThemeName(theme),
    themeType: theme,
    useTokenTransformer: true,
    preferredHighlighter: PREFERRED_HIGHLIGHTER,
    unsafeCSS: DIFF_SURFACE_THEME_UNSAFE_CSS,
    overflow: "wrap" as const,
    disableFileHeader: mode !== "review",
  };
  function change(event: { file: FileContents }) {
    onChange(event.file.contents);
  }
  const header =
    mode === "review"
      ? {
          renderHeaderFilenameSuffix: () => (
            <span className="inline-flex rounded-md ring-2 ring-primary ring-offset-2 ring-offset-background">
              <EditDiffButton path={file.name} onClick={onEdit} />
            </span>
          ),
        }
      : {};
  const props = { edit: mode !== "review", onEditChange: change, ...header };
  return (
    <EditProvider createEditor={createEditor}>
      {mode === "file" || file.contents === original.contents ? (
        <File {...props} file={file} options={options} />
      ) : (
        <FileDiff
          {...props}
          fileDiff={parseDiffFromFile(original, file)}
          options={{ ...options, diffStyle: "unified" }}
        />
      )}
    </EditProvider>
  );
}

export default function PreviewDiff({
  step,
  go,
  guide,
  draft,
  onChange,
  viewKey,
}: PreviewExampleProps & {
  draft: string | null;
  onChange: (contents: string) => void;
  viewKey: string;
}) {
  const gt = useGT();

  const reviewed = step === "saved" || step === "compare" || step === "review";
  const contents = draft ?? (reviewed ? simplified : initial);
  const changed = reviewed || draft !== null;
  const mode =
    step === "pencil" || step === "review"
      ? "review"
      : step === "file" || step === "saved"
        ? "file"
        : "diff";
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="drag-region flex h-(--workspace-topbar-height) shrink-0 items-center gap-2 pe-36 ps-(--workspace-controls-left) text-sm font-medium sm:pe-64">
        <ProjectMonogram text="ST" color="emerald" />
        <span className="truncate">{task.title}</span>
      </div>
      <div
        className={cn(
          "grid min-h-0 flex-1",
          step === "changes" && "max-md:grid-rows-[minmax(0,1fr)_auto]",
          step === "changes"
            ? "md:grid-cols-[1fr_23rem]"
            : "md:grid-cols-[minmax(16rem,1fr)_minmax(26rem,48%)]",
        )}
      >
        <div className={cn("min-h-0 overflow-y-auto", step !== "changes" && "max-md:hidden")}>
          <PreviewConversation thread={task} />
        </div>
        <div className={cn("flex min-h-0 flex-col", step !== "changes" && "border-s")}>
          {step === "changes" ? (
            <div className="mx-4 space-y-2 rounded-xl border bg-card p-3 text-sm">
              <div className="flex items-center gap-2 px-2 py-1 text-muted-foreground">
                <GitBranchIcon className="size-4" /> {"main"}
              </div>
              <div className="rounded-lg ring-2 ring-primary ring-offset-2 ring-offset-card">
                <ThreadDetailsControl
                  type="button"
                  variant="ghost"
                  size="sm"
                  part="row"
                  onClick={() => go("pencil")}
                >
                  <FileDiffIcon className="size-4" />
                  <T>Changes</T>
                  <span className="text-muted-foreground">
                    <T>Uncommitted</T>
                  </span>
                  <span className="ms-auto font-mono text-diff-addition-foreground">{"+1"}</span>
                  <span className="font-mono text-muted-foreground">{"−0"}</span>
                </ThreadDetailsControl>
              </div>
            </div>
          ) : (
            <div data-preview-editor="" className="min-h-0 overflow-auto">
              {mode !== "review" && (
                <div
                  className={cn(
                    "p-1",
                    step === "edit" &&
                      "[&_[data-slot=toggle]:last-child]:ring-2 [&_[data-slot=toggle]:last-child]:ring-primary",
                    step === "saved" &&
                      "[&_[data-slot=toggle]:first-child]:ring-2 [&_[data-slot=toggle]:first-child]:ring-primary",
                    step === "compare" &&
                      "[&_[data-slot=button]]:ring-2 [&_[data-slot=button]]:ring-primary",
                  )}
                >
                  <DiffEditorControls
                    path={original.name}
                    status={gt("Saved")}
                    mode={mode}
                    onModeChange={(next) => {
                      if (next === "file") go(changed ? "saved" : "file");
                      else go(changed ? "compare" : "edit");
                    }}
                    onClose={() => {
                      onChange(contents);
                      go("review");
                    }}
                  />
                </div>
              )}
              <SampleFile
                key={viewKey}
                contents={contents}
                mode={mode}
                onChange={onChange}
                onEdit={() => {
                  if (step === "review") onChange(contents);
                  go("edit");
                }}
              />
            </div>
          )}
          <div className="flex max-h-[48dvh] shrink-0 flex-col px-3 py-3 md:mt-4 [@media(height<32rem)]:mt-0 [@media(height<32rem)]:p-2">
            {guide}
          </div>
        </div>
      </div>
    </div>
  );
}
