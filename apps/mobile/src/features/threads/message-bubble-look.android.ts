import { threadBubbleLooks as chatBubbleLooks } from "./message-bubble-colors";
import type { MobileThemeVariables } from "../../lib/mobileTheme";
import type {
  MarkdownStyleSet,
  MessageBubbleLook,
  MessageGapInput,
  MessageStatusInput,
  ThreadBubbleLooks,
} from "./message-bubble-look.types";
import { THREAD_WORK_ROW_MIN_HEIGHT } from "../../lib/layout";

export const MESSAGE_ACTIONS_ON_TAP = false;

export const TYPING_ROW_HEIGHT = THREAD_WORK_ROW_MIN_HEIGHT;

export const FOLD_ROW_LOOK = {
  row: "mb-1 flex-row items-center border-b border-border-subtle px-2",
  content: "",
  gap: "gap-2",
  label: "text-sm",
  chevronSize: 15,
} as const;

export function messageGapClass({ groupedWithNext }: MessageGapInput): string {
  return groupedWithNext ? "mb-1" : "mb-2";
}

export function replyGapClass(input: {
  readonly endsGroup: boolean;
  readonly endsTurn: boolean;
}): string {
  return input.endsTurn ? "mb-5" : "mb-1";
}

export function messageStatus(input: MessageStatusInput): string | null {
  return input.delivery === "pending" ? input.pendingLabel : input.time;
}

export function threadBubbleLooks(
  theme: MobileThemeVariables,
  user: MessageBubbleLook,
  assistant: MarkdownStyleSet,
  surface: "home" | "thread" = "thread",
): ThreadBubbleLooks {
  if (surface === "home") return chatBubbleLooks(theme, user, assistant, surface);
  return {
    own: user,
    reply: {
      ...assistant,
      bubbleColor: theme["--color-agent-bubble"],
      typingDotColor: theme["--color-agent-bubble-foreground-muted"],
    },
  };
}
