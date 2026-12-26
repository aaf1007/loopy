import type { KeyboardEvent as ReactKeyboardEvent } from "react";

/**
 * An Escape that must not close or clear anything: a held key still repeating after it closed the
 * layer above, or one that only cancels an input method's composition.
 */
export function isStrayEscape(event: KeyboardEvent): boolean {
  // Some IMEs cancel composition with an Escape that reports keyCode 229.
  return event.repeat || event.isComposing || event.keyCode === 229;
}

/**
 * Escape clears a search field before it reaches the layer around it. Use with `type="text"`:
 * native search inputs clear on Escape even during IME composition.
 */
export function clearSearchOnEscape(
  event: ReactKeyboardEvent<HTMLInputElement>,
  query: string,
  clear: () => void,
): void {
  if (event.key !== "Escape" || event.defaultPrevented) return;
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const stray = isStrayEscape(event.nativeEvent);
  if (!stray && !query) return;
  event.stopPropagation();
  if (stray) return;
  event.preventDefault();
  clear();
}
