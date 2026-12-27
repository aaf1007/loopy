import { useGT } from "gt-react";
import { useLayoutEffect } from "react";
import { useResizeDrag } from "../../hooks/useResizeDrag";
import { useStableCallback } from "../../hooks/useStableCallback";
import { cn } from "../../lib/utils";
import type { ThreadDivider } from "./threadLayout";

export function ThreadSplitHandle({
  divider,
  origin,
  onResize,
  onPreview,
}: {
  divider: ThreadDivider;
  origin: number;
  onResize: (id: number, ratio: number) => void;
  onPreview: (id: number, ratio: number | null) => void;
}) {
  const gt = useGT();
  const { axis, bounds, offset, min, max } = divider;
  const vertical = axis === "x";
  const length = vertical ? bounds.width : bounds.height;
  const resize = (size: number) => {
    if (length > 0) onResize(divider.id, Math.min(max, Math.max(min, size)) / length);
    return size;
  };
  const resizeAtPointer = useStableCallback((position: number) => {
    const size = position - origin;
    if (length > 0) onPreview(divider.id, Math.min(max, Math.max(min, size)) / length);
    return size;
  });
  const finishResize = useStableCallback(resize);
  const {
    ref,
    refresh,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onLostPointerCapture,
  } = useResizeDrag<HTMLDivElement>(() => ({
    edge: vertical ? "right" : "bottom",
    size: origin + offset,
    bounds: { min: origin + min, max: origin + max },
    resize: resizeAtPointer,
    finish: finishResize,
    cleanup: () => onPreview(divider.id, null),
  }));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the captured pointer over the divider if the window or sidebar moves during a drag
  useLayoutEffect(
    () => refresh({ min: origin + min, max: origin + max }),
    [refresh, origin, min, max],
  );

  return (
    <div
      ref={ref}
      role="separator"
      aria-label={gt("Resize chat panes")}
      aria-orientation={vertical ? "vertical" : "horizontal"}
      aria-valuenow={Math.round(offset)}
      aria-valuemin={Math.round(min)}
      aria-valuemax={Math.round(max)}
      tabIndex={0}
      className={cn(
        "group absolute z-10 flex touch-none items-center justify-center outline-none select-none [-webkit-app-region:no-drag]",
        vertical
          ? "w-2 -translate-x-1/2 cursor-col-resize"
          : "h-2 -translate-y-1/2 cursor-row-resize",
      )}
      style={
        vertical
          ? { top: bounds.top, height: bounds.height, left: bounds.left + offset }
          : { left: bounds.left, width: bounds.width, top: bounds.top + offset }
      }
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onLostPointerCapture={onLostPointerCapture}
      onDoubleClick={() => resize(length / 2)}
      onKeyDown={(event) => {
        if (event.key === (vertical ? "ArrowLeft" : "ArrowUp")) resize(offset - 24);
        else if (event.key === (vertical ? "ArrowRight" : "ArrowDown")) resize(offset + 24);
        else if (event.key === "Home") resize(min);
        else if (event.key === "End") resize(max);
        else if (event.key === "Enter") resize(length / 2);
        else return;
        event.preventDefault();
      }}
    >
      <span
        aria-hidden
        className={cn(
          "bg-border group-hover:bg-primary/60 group-focus-visible:bg-primary group-active:bg-primary",
          vertical
            ? "h-full w-px group-focus-visible:w-0.5"
            : "h-px w-full group-focus-visible:h-0.5",
        )}
      />
    </div>
  );
}
