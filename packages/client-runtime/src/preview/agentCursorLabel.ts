import type { PreviewPointerAction } from "@t3tools/contracts";
import { mFallback, msg } from "gt-i18n";

const LABELS: Record<PreviewPointerAction, string> = {
  click: msg("Click", { $context: "label beside the agent's cursor while it clicks" }),
  type: msg("Type", { $context: "verb, label beside the agent's cursor while it types text" }),
  scroll: msg("Scroll", { $context: "verb, label beside the agent's cursor while it scrolls" }),
  hover: msg("Hover", { $context: "verb, label beside the agent's cursor while it points" }),
  drag: msg("Drag", { $context: "verb, label beside the agent's cursor while it drags" }),
  select: msg("Select", {
    $context: "verb, label beside the agent's cursor while it picks an option",
  }),
  upload: msg("Upload", {
    $context: "verb, label beside the agent's cursor while it adds a file to the page",
  }),
  press: msg("Press key", {
    $context: "label beside the agent's cursor while it presses a keyboard key",
  }),
  navigate: msg("Open page", {
    $context: "label beside the agent's cursor while it goes to another page",
  }),
};

export const AGENT_CURSOR_ACTIONS = Object.keys(LABELS) as ReadonlyArray<PreviewPointerAction>;

/** Null for an action this client does not know, from a newer server. */
export const agentCursorLabel = (
  action: string,
  resolve: (message: string) => string = mFallback,
): string | null =>
  Object.hasOwn(LABELS, action) ? resolve(LABELS[action as PreviewPointerAction]) : null;
