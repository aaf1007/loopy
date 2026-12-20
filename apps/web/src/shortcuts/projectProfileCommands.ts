import { dispatchCommandPalette, useCommandPaletteStore } from "../commandPaletteStore";
import { isEditableFocused } from "../lib/editableFocus";
import { isPreviewFocused } from "../lib/previewFocus";
import { isTerminalFocused } from "../lib/terminalFocus";
import { isModelPickerOpen } from "../modelPickerVisibility";
import { useUiStateStore } from "../uiStateStore";
import type { CommandHandler } from "./dispatcher";

export function cycleProjectProfile(direction: "next" | "previous"): void {
  const { projectProfiles, activeProjectProfileId, dispatchProjectProfile } =
    useUiStateStore.getState();
  if (projectProfiles.length === 0) return;
  const ids = [null, ...projectProfiles.map(({ id }) => id)];
  const offset = direction === "next" ? 1 : -1;
  const index = (ids.indexOf(activeProjectProfileId) + offset + ids.length) % ids.length;
  dispatchProjectProfile({ type: "select", id: ids[index]! });
}

export function profileInputBlocked(target: EventTarget | null): boolean {
  return (
    useCommandPaletteStore.getState().open ||
    isModelPickerOpen() ||
    isTerminalFocused() ||
    isPreviewFocused() ||
    isEditableFocused() ||
    isEditableFocused(target) ||
    (target instanceof Element &&
      !!target.closest(
        "[data-terminal-owner], .cm-editor, .monaco-editor, [data-keybinding-capture]",
      )) ||
    !!document.querySelector(
      ':is(dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"], [data-app-modal]):not([hidden], [data-closed], [aria-hidden="true"])',
    )
  );
}

function profileShortcut(run: () => void): CommandHandler {
  return (event) => {
    if (
      event.isComposing ||
      event.keyCode === 229 ||
      (event.key === "Tab" && (event.metaKey || event.altKey || event.ctrlKey)) ||
      event.getModifierState("AltGraph") ||
      useUiStateStore.getState().projectProfiles.length === 0 ||
      profileInputBlocked(event.target)
    )
      return false;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) run();
  };
}

export const projectProfileCommands = {
  "projectProfile.switch": profileShortcut(() =>
    dispatchCommandPalette({ _tag: "OpenProjectProfiles", recent: false }),
  ),
  "projectProfile.recent": profileShortcut(() =>
    dispatchCommandPalette({ _tag: "OpenProjectProfiles", recent: true }),
  ),
  "projectProfile.next": profileShortcut(() => cycleProjectProfile("next")),
  "projectProfile.previous": profileShortcut(() => cycleProjectProfile("previous")),
};
