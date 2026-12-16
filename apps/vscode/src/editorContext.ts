// @effect-diagnostics nodeBuiltinImport:off - The extension host resolves native editor paths.
import { t } from "./strings";
import * as NodePath from "node:path";
import type { TextEditor } from "vscode";
import { PROVIDER_SEND_TURN_MAX_INPUT_CHARS } from "@t3tools/contracts";
import { resolveWorkspaceFile, type WorkspaceRoots } from "./openFile";

export type EditorSnapshot = {
  path: string;
  text: string;
  dirty: boolean;
  range: string | null;
};

export function rangeLabel({
  start,
  end,
}: {
  start: { line: number };
  end: { line: number; character: number };
}) {
  const last = end.character === 0 && end.line > start.line ? end.line : end.line + 1;
  return last === start.line + 1 ? "L" + last : "L" + (start.line + 1) + "–" + last;
}

export function captureEditor(
  editor: TextEditor | undefined,
  selection: boolean,
): EditorSnapshot | string {
  if (!editor || editor.document.uri.scheme !== "file" || editor.document.isUntitled)
    return t(
      "Open a local file in this workspace first. Save untitled documents before attaching them.",
    );
  const { document } = editor;
  if (selection && (editor.selection.isEmpty || editor.selections.length !== 1))
    return t("Select a single block of text to send to Loopy.");
  const range = selection ? editor.selection : undefined;
  const size = range
    ? document.offsetAt(range.end) - document.offsetAt(range.start)
    : document.offsetAt(document.lineAt(document.lineCount - 1).range.end);
  if (size > PROVIDER_SEND_TURN_MAX_INPUT_CHARS)
    return t("This file is too large. Select a smaller section.");
  const text = document.getText(range);
  if (!text || text.includes("\0")) return t("Only non-empty text can be attached.");
  return {
    path: document.uri.fsPath,
    text,
    dirty: document.isDirty,
    range: range ? rangeLabel(range) : null,
  };
}

export async function resolveSnapshot(snapshot: EditorSnapshot, checkout: WorkspaceRoots) {
  const file = await resolveWorkspaceFile(snapshot.path, checkout);
  if (!file) return null;
  const path = NodePath.relative(file.root, file.path).split(NodePath.sep).join("/");
  const label = path + (snapshot.range ? "#" + snapshot.range : "");
  const href =
    "./" +
    path
      .split("/")
      .map((segment) => encodeURIComponent(segment).replaceAll("(", "%28").replaceAll(")", "%29"))
      .join("/") +
    (snapshot.range ? "#" + snapshot.range.replace("–", "-L") : "");
  return { label, href, dirty: snapshot.dirty, text: snapshot.text };
}

export type EditorAttachment = NonNullable<Awaited<ReturnType<typeof resolveSnapshot>>> & {
  id: string;
};

export function withEditorContext(prompt: string, files: readonly EditorAttachment[]) {
  return [
    prompt.trim(),
    ...files.map(({ label, href, dirty, text }) => {
      // Source can itself contain Markdown fences. Keep it inside a single code block.
      const fence = "`".repeat(
        (text.match(/`{3,}/g) ?? []).reduce((n, s) => Math.max(n, s.length + 1), 3),
      );
      return (
        "Editor snapshot [" +
        label.replace(/[\\[\]`*_<>]/g, "\\$&").replace(/[\r\n]/g, " ") +
        "](" +
        href +
        ")" +
        (dirty ? " (unsaved changes)" : "") +
        "\n" +
        fence +
        "\n" +
        text +
        "\n" +
        fence
      );
    }),
  ].join("\n\n");
}
