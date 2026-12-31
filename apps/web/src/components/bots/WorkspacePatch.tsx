import type { TurnDiffSection } from "@t3tools/client-runtime/state/thread-repositories";
import type { ReactNode } from "react";
import { useGT } from "gt-react";
import { ChevronRightIcon, FileDiffIcon } from "lucide-react";
import {
  buildFileDiffIdentityKey,
  getRenderablePatchSections,
  resolveFileDiffPath,
} from "~/lib/diffRendering";
import { buildDiffReviewLines } from "~/reviewCommentContext";

function preview(sections: ReadonlyArray<TurnDiffSection>) {
  if (sections.reduce((size, section) => size + section.diff.length, 0) > 512_000) return;
  const patch = getRenderablePatchSections(sections, "chat-workspace");
  if (patch?.kind !== "files") return;
  const files = [];
  let remaining = 180;
  let partial = false;
  for (const file of patch.files) {
    if (files.length === 12 || !remaining) break;
    const limit = Math.min(60, remaining);
    const lines = buildDiffReviewLines(file, false, { startIndex: 0, endIndex: limit });
    if (!lines.length || lines.length > limit) partial = true;
    const rows = lines.slice(0, limit);
    remaining -= rows.length;
    files.push({ key: buildFileDiffIdentityKey(file), name: resolveFileDiffPath(file), rows });
  }
  return { files, partial: partial || files.length < patch.files.length };
}

export function WorkspacePatch({
  sections,
  open,
  count,
  children,
}: {
  children?: ReactNode;
  sections: ReadonlyArray<TurnDiffSection>;
  open: () => void;
  count: number;
}) {
  const gt = useGT();
  const patch = preview(sections);
  const partial = !patch || patch.partial || patch.files.length < count;
  return (
    <>
      {patch?.files.map(({ key, name, rows }) => (
        <details
          key={key}
          className="workspace-file group/diff overflow-hidden border border-(--chat-line) bg-(--chat-elev)"
          open={!!rows.length}
        >
          <summary className="flex cursor-pointer list-none items-center gap-1.75 px-2.75 py-2.5 wrap-anywhere group-open/diff:border-b group-open/diff:border-(--chat-line) hover:bg-(--chat-hover) [&::-webkit-details-marker]:hidden">
            <ChevronRightIcon size={14} className="shrink-0 group-open/diff:rotate-90" />
            <bdi>{name}</bdi>
          </summary>
          {!rows.length ? (
            <button type="button" onClick={open} className="mx-3 my-2 text-xs text-(--chat-focus)">
              {gt("Open diff")}
            </button>
          ) : (
            <div dir="ltr" className="workspace-patch">
              {rows.map(({ change, content, oldLineNumber, newLineNumber }) => (
                <div key={`${oldLineNumber}:${newLineNumber}`} data-change={change}>
                  <span>{oldLineNumber}</span>
                  <span>{newLineNumber}</span>
                  <code>
                    {change === "add" ? "+ " : change === "delete" ? "− " : "  "}
                    {content}
                  </code>
                </div>
              ))}
            </div>
          )}
        </details>
      ))}
      {children}
      {(!children || partial) && (
        <button
          type="button"
          onClick={open}
          className="flex min-h-8 items-center justify-center gap-2 rounded-full bg-(--chat-tile) px-2 py-1.5 text-caption font-medium hover:bg-(--chat-press)"
        >
          <FileDiffIcon size={16} />
          {partial && <>{gt("Partial diff preview")} · </>}
          {gt("Open diff")}
        </button>
      )}
    </>
  );
}
