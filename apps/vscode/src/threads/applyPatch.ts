import type {
  ReadOnlyTimelineSnapshot,
  TimelineUpdatePatch,
  ReadOnlyTimelineItem,
} from "./timeline.ts";
/**
 * Applies a `TimelineUpdatePatch` to the previous view snapshot, reproducing
 * the exact target `ReadOnlyTimelineSnapshot`.
 */
export function applyTimelineUpdatePatch(
  previous: ReadOnlyTimelineSnapshot | null,
  patch: TimelineUpdatePatch,
): ReadOnlyTimelineSnapshot | null {
  if (patch.kind === "noop") return previous;
  if (patch.kind === "reset") return patch.snapshot;
  if (
    previous === null ||
    previous.environmentId !== patch.environmentId ||
    previous.threadId !== patch.threadId
  ) {
    return previous;
  }

  const removed = new Set(patch.removedItemIds);
  const updatedById = new Map(patch.updatedItems.map((item) => [item.id, item] as const));
  const deltaById = new Map(patch.textDeltas.map((delta) => [delta.id, delta] as const));

  const retained = previous.items.flatMap((item): ReadOnlyTimelineItem[] => {
    if (removed.has(item.id)) return [];
    const replacement = updatedById.get(item.id);
    if (replacement !== undefined) return [replacement];
    const delta = deltaById.get(item.id);
    if (delta !== undefined) {
      if (item.kind === "assistant-message" && delta.kind === "assistant-message") {
        return [
          {
            ...item,
            text: `${item.text}${delta.textDelta}`,
            streaming: delta.streaming,
            updatedAt: delta.updatedAt,
            position: delta.position,
          },
        ];
      }
      if (item.kind === "reasoning" && delta.kind === "reasoning") {
        return [
          {
            ...item,
            text: `${item.text}${delta.textDelta}`,
            streaming: delta.streaming,
            updatedAt: delta.updatedAt,
            position: delta.position,
          },
        ];
      }
    }
    return [item];
  });

  const combined = [...patch.prependedItems, ...retained, ...patch.appendedItems].map(
    (item, index) => (item.position === index ? item : { ...item, position: index }),
  );

  return {
    ...previous,
    ...patch.metadata,
    items: combined,
  };
}
