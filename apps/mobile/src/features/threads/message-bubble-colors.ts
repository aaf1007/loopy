import {
  DEFAULT_MOBILE_THEME_ID,
  flattenThemeColor,
  themeColorWithContrast,
  type MobileThemeId,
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
  botTheme?: MobileThemeId,
): ThreadBubbleLooks {
  const branded = botTheme === DEFAULT_MOBILE_THEME_ID;
  const dark = isDarkThemeColor(theme["--color-screen"]);
  const own = branded
    ? dark
      ? "#39393b"
      : "#272729"
    : botTheme
      ? theme["--color-foreground"]
      : theme["--color-own-bubble"];
  const ownText = branded
    ? "#ffffff"
    : botTheme
      ? theme["--color-screen"]
      : theme["--color-own-bubble-foreground"];
  const ownMuted = botTheme ? ownText : theme["--color-own-bubble-foreground-muted"];
  const ownFence = botTheme
    ? flattenThemeColor(themeColorWithAlpha(ownText, 0.08), own)
    : theme["--color-own-bubble-fence-bg"];
  const agent = branded ? (dark ? "#212121" : "#efeff0") : theme["--color-agent-bubble"];
  const agentText = branded
    ? dark
      ? "#f3f3f3"
      : "#202021"
    : theme["--color-agent-bubble-foreground"];
  const agentMuted = branded
    ? themeColorWithContrast(theme["--color-agent-bubble-foreground-muted"], agent)
    : theme["--color-agent-bubble-foreground-muted"];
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
        linkColor: botTheme ? ownText : theme["--color-own-bubble-link"],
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
        linkColor: branded ? (dark ? "#92bdff" : "#2162ba") : theme["--color-agent-bubble-link"],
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
