import { MessagesSquareIcon } from "lucide-react";
import { useGT } from "gt-react";
import { createPortal } from "react-dom";

import { useThreadContextDragGhost } from "./threadContextDrag";

export function ThreadContextDragGhost() {
  const gt = useGT();
  const ghost = useThreadContextDragGhost();
  if (ghost === null) return null;
  const { preview } = ghost;
  const labelY = preview ? preview.bounds.top + preview.bounds.height / 2 : null;
  const top =
    labelY !== null && ghost.y < labelY + 12 && ghost.y > labelY - 72 ? labelY + 22 : ghost.y + 12;
  return createPortal(
    <>
      {preview && (
        <div
          aria-hidden
          data-thread-drop-preview={preview.zone}
          className="pointer-events-none fixed z-[99] p-1.5"
          style={preview.bounds}
        >
          <div className="flex h-full items-center justify-center rounded-xl border-2 border-primary/70 bg-primary/12">
            <span className="rounded-full bg-primary px-3 py-1 text-xs font-medium text-primary-foreground shadow-sm">
              {
                {
                  left: gt("Split left"),
                  right: gt("Split right"),
                  top: gt("Split above"),
                  bottom: gt("Split below"),
                  center: gt("Open here"),
                }[preview.zone]
              }
            </span>
          </div>
        </div>
      )}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed left-0 top-0 z-[100] flex max-w-72 items-center gap-2 rounded-lg border bg-popover px-3 py-2 text-sm shadow-lg"
        style={{
          transform: `translate(min(${ghost.x + 12}px, calc(100vw - 100% - 8px)), min(${top}px, calc(100vh - 100% - 8px)))`,
        }}
      >
        <MessagesSquareIcon className="size-4 shrink-0 text-secondary-label" />
        <span className="truncate">{ghost.title}</span>
        {ghost.count > 1 ? (
          <span className="shrink-0 rounded-full bg-muted px-1.5 text-xs text-secondary-label">
            +{ghost.count - 1}
          </span>
        ) : null}
      </div>
    </>,
    document.body,
  );
}
