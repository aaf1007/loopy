import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "../../state/atom-registry";
import { dismissThreadUndoNotice } from "./thread-undo-notice";

/** Keys of the threads picked in the thread list; null while the list is not selecting. */
export const threadSelectionAtom = Atom.make<ReadonlySet<string> | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:thread-selection"),
);

export function startThreadSelection(key: string) {
  dismissThreadUndoNotice();
  appAtomRegistry.set(threadSelectionAtom, new Set([key]));
}

export function endThreadSelection() {
  appAtomRegistry.set(threadSelectionAtom, null);
}

export function toggleThreadSelected(key: string) {
  const selection = appAtomRegistry.get(threadSelectionAtom);
  if (selection === null) return;
  const next = new Set(selection);
  if (!next.delete(key)) next.add(key);
  appAtomRegistry.set(threadSelectionAtom, next);
}

/** Drops picks that a filter or a closed section hides, so an action never outlives its count. */
export function keepThreadsSelected(keys: ReadonlySet<string>) {
  if (appAtomRegistry.get(threadSelectionAtom) !== null)
    appAtomRegistry.set(threadSelectionAtom, keys);
}

/** Leaves the threads that still need the user selected, and ends the selection without any. */
export function deselectThreads(keys: ReadonlySet<string>) {
  const selection = appAtomRegistry.get(threadSelectionAtom);
  if (selection === null) return;
  const next = new Set([...selection].filter((key) => !keys.has(key)));
  appAtomRegistry.set(threadSelectionAtom, next.size > 0 ? next : null);
}

export function useThreadSelection() {
  return useAtomValue(threadSelectionAtom);
}

export function useThreadsSelecting() {
  return useAtomValue(threadSelectionAtom, (selection) => selection !== null);
}

/** Null while the list is not selecting. A row reads only its own pick, so toggling one row leaves the rest alone. */
export function useThreadPicked(key: string) {
  return useAtomValue(threadSelectionAtom, (selection) =>
    selection === null ? null : selection.has(key),
  );
}
