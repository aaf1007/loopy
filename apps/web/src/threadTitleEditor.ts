import { create } from "zustand";

interface ThreadTitleEditor {
  readonly threadKey: string;
  readonly startRename: () => void;
}

const useThreadTitleEditorStore = create<{ readonly editor: ThreadTitleEditor | null }>(() => ({
  editor: null,
}));

/** Offers the title editor on screen to the command palette until the returned cleanup runs. */
export function offerThreadTitleEditor(editor: ThreadTitleEditor): () => void {
  useThreadTitleEditorStore.setState({ editor });
  return () =>
    useThreadTitleEditorStore.setState((state) =>
      state.editor === editor ? { editor: null } : state,
    );
}

/** Starts a rename in the thread's title, or undefined while no editor for it is on screen. */
export function useThreadTitleRename(threadKey: string | null): (() => void) | undefined {
  return useThreadTitleEditorStore(({ editor }) =>
    editor?.threadKey === threadKey ? editor?.startRename : undefined,
  );
}
