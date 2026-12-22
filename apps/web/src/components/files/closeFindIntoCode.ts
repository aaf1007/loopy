import type { Editor, EditorType } from "@pierre/diffs/edit";
import type { KeyboardEvent, MouseEvent } from "react";

function positionOf(node: Node, offset: number) {
  const row = node.parentElement?.closest<HTMLElement>("[data-line]");
  if (!row) return null;
  const before = document.createRange();
  before.setStart(row, 0);
  before.setEnd(node, offset);
  return { line: Number(row.dataset.line) - 1, character: before.toString().length };
}

/** Pierre exposes its current match only as a highlight, which every editor on the page shares. */
function currentMatch(root: Node) {
  const ranges = [...(CSS.highlights?.get("diffs-search-current") ?? [])].filter(
    (range) => range.startContainer.getRootNode() === root,
  );
  const [first, last] = [ranges.at(0), ranges.at(-1)];
  const start = first && positionOf(first.startContainer, first.startOffset);
  const end = last && positionOf(last.endContainer, last.endOffset);
  return start && end ? { start, end, direction: "forward" as const } : null;
}

/**
 * Pierre removes its focused Find panel without moving focus back to the code. Pass every captured
 * keydown and click around the editor here. Only the user closing the panel moves focus, so a panel
 * that goes away with its file takes none from anything else.
 */
export function closeFindIntoCode(
  event: KeyboardEvent<HTMLElement> | MouseEvent<HTMLElement>,
  editor: Pick<Editor<EditorType>, "blur" | "focus" | "getViewState" | "setSelections"> | null,
) {
  const path = event.nativeEvent.composedPath();
  // The panel's host and an element in its shadow root share this attribute.
  const panel = path.findLast(
    (node): node is HTMLElement =>
      node instanceof HTMLElement && node.matches("[data-search-panel]"),
  );
  const close = panel?.shadowRoot?.querySelector<HTMLElement>("[data-search-close]");
  if (!panel || !close || !editor) return;
  const closing =
    "key" in event
      ? // Safari reports the Escape that ends a composition after it, as key code 229.
        event.key === "Escape" && !event.nativeEvent.isComposing && event.keyCode !== 229
      : path.includes(close);
  if (!closing) return;
  event.preventDefault();
  event.stopPropagation();
  const root = panel.getRootNode();
  const code =
    root instanceof ShadowRoot &&
    root.querySelector<HTMLElement>("[data-content][contenteditable=true]");
  const match = currentMatch(root);
  // Stays inside the panel's shadow root, so it reaches Pierre without coming back through here.
  close.dispatchEvent(new MouseEvent("click"));
  if (!code) return;
  if (match) {
    // Pierre follows this with a delayed focus that can collapse the selection. Blur cancels it.
    editor.setSelections([match]);
    editor.blur();
  }
  if (editor.getViewState().selections?.length) code.focus({ preventScroll: true });
  else editor.focus({ preventScroll: true, lineNumber: "first-visible" });
}
