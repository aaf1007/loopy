import type { MessageGapInput, MessageStatusInput } from "./message-bubble-look.types";
export { threadBubbleLooks } from "./message-bubble-colors";

/** A message's time and actions stay hidden until its bubble is tapped. */
export const MESSAGE_ACTIONS_ON_TAP = true;

export const TYPING_ROW_HEIGHT = 42;

export const FOLD_ROW_LOOK = {
  row: "mb-1 flex-row items-center px-2",
  content: "justify-center",
  gap: "gap-1",
  label: "text-xs",
  chevronSize: 9,
} as const;

export function messageGapClass({ endsGroup }: MessageGapInput): string {
  return endsGroup ? "mb-[10px]" : "mb-[3px]";
}

export function replyGapClass(input: {
  readonly endsGroup: boolean;
  readonly endsTurn: boolean;
}): string {
  return messageGapClass({ endsGroup: input.endsGroup || input.endsTurn, groupedWithNext: false });
}

/** The gray text under a message, or null when there is nothing to say. */
export function messageStatus(input: MessageStatusInput): string | null {
  if (!input.own) return input.delivery === "pending" ? input.pendingLabel : input.time;
  const state =
    input.delivery === "pending"
      ? input.pendingLabel
      : input.delivery === "delivered" && input.newestOwn
        ? input.deliveredLabel
        : null;
  const parts = [state, input.showsActions ? input.time : null].filter((part) => part !== null);
  return parts.length === 0 ? null : parts.join(" · ");
}
