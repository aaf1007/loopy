import {
  flattenThemeColor,
  isDarkThemeColor,
  themeColorWithAlpha,
  type MobileThemeVariables,
} from "../../lib/mobileTheme";
import type {
  MarkdownStyleSet,
  MessageBubbleLook,
  ThreadBubbleLooks,
} from "./message-bubble-look.types";

export function threadBubbleLooks(
  theme: MobileThemeVariables,
  user: MessageBubbleLook,
  assistant: MarkdownStyleSet,
  surface: "home" | "thread" = "thread",
): ThreadBubbleLooks {
  const home = surface === "home";
  const own = home ? theme["--color-foreground"] : theme["--color-own-bubble"];
  const ownText = home ? theme["--color-screen"] : theme["--color-own-bubble-foreground"];
  const ownMuted = home ? ownText : theme["--color-own-bubble-foreground-muted"];
  const ownFence = home
    ? flattenThemeColor(themeColorWithAlpha(ownText, 0.08), own)
    : theme["--color-own-bubble-fence-bg"];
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
        linkColor: home ? ownText : theme["--color-own-bubble-link"],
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
