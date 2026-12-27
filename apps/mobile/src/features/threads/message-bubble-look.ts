import { isDarkThemeColor, type MobileThemeVariables } from "../../lib/mobileTheme";
import type {
  MarkdownStyleSet,
  MessageBubbleLook,
  MessageGapInput,
  MessageStatusInput,
  ThreadBubbleLooks,
} from "./message-bubble-look.types";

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

export function threadBubbleLooks(
  theme: MobileThemeVariables,
  user: MessageBubbleLook,
  assistant: MarkdownStyleSet,
): ThreadBubbleLooks {
  const own = theme["--color-own-bubble"];
  const ownText = theme["--color-own-bubble-foreground"];
  const ownMuted = theme["--color-own-bubble-foreground-muted"];
  const ownFence = theme["--color-own-bubble-fence-bg"];
  const agent = theme["--color-agent-bubble"];
  const agentText = theme["--color-agent-bubble-foreground"];
  const agentMuted = theme["--color-agent-bubble-foreground-muted"];
  const agentBorder = theme["--color-agent-bubble-border"];
  return {
    own: {
      bubbleColor: own,
      actionColor: ownMuted,
      labelColor: ownText,
      nativeTextStyle: {
        ...user.nativeTextStyle,
        color: ownText,
        strongColor: ownText,
        mutedColor: ownText,
        linkColor: theme["--color-own-bubble-link"],
        linkUnderline: true,
        inlineCodeColor: ownMuted,
        codeColor: isDarkThemeColor(ownFence) ? "#ffffff" : "#000000",
        codeBackgroundColor: ownFence,
        codeBlockBackgroundColor: ownFence,
        codeAppearance: isDarkThemeColor(ownFence) ? "dark" : "light",
        fileTextColor: ownText,
        quoteMarkerColor: ownText,
        dividerColor: ownText,
        chipSurfaceColor: own,
        contextChipBorderColor: ownMuted,
        selectionColor: ownText,
        selectionHandleColor: ownText,
      },
    },
    reply: {
      bubbleColor: agent,
      typingDotColor: agentMuted,
      nativeTextStyle: {
        ...assistant.nativeTextStyle,
        color: agentText,
        strongColor: agentText,
        mutedColor: agentText,
        linkColor: theme["--color-agent-bubble-link"],
        inlineCodeColor: agentMuted,
        codeColor: theme["--color-foreground"],
        codeBlockBackgroundColor: theme["--color-screen"],
        fileTextColor: agentText,
        quoteMarkerColor: agentBorder,
        dividerColor: agentBorder,
        chipSurfaceColor: agent,
        contextChipBorderColor: agentBorder,
      },
    },
  };
}
