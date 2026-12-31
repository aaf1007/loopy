import type { ReactNode } from "react";
import type { ColorValue, ViewStyle } from "react-native";

import type { deriveThreadWorkLogSizing } from "../../lib/layout";

/** Tapping the bubble shows or hides its message's time and actions. */
export interface BubblePress {
  readonly accessibilityLabel: string;
  readonly expanded: boolean;
  readonly onPress: () => void;
}

export interface MessageBubbleProps {
  readonly color: ColorValue;
  readonly tail: boolean;
  readonly press: BubblePress | undefined;
  readonly style: ViewStyle;
  readonly children: ReactNode;
}

export interface ReplyBubbleProps {
  readonly botChat: boolean;
  readonly color: ColorValue;
  readonly tail: boolean;
  /** Content that needs a definite width rather than one that hugs it. */
  readonly wide: boolean;
  readonly percentWidth: boolean;
  readonly press: BubblePress | undefined;
  readonly children: ReactNode;
}

export interface ReplyTimeProps {
  readonly markdown: string;
  readonly time: string;
  readonly revealed: boolean;
}

export interface MessageTimeLineProps {
  readonly createdAt: string;
  readonly formatTime: (input: string, nowMs?: number) => string;
}

export interface ThreadTypingRowProps {
  readonly rowSizing: ReturnType<typeof deriveThreadWorkLogSizing>;
  readonly iconSubtleColor: ColorValue;
  readonly bubbleColor: ColorValue;
  readonly dotColor: ColorValue;
  readonly label?: string | undefined;
  readonly sending?: boolean | undefined;
  readonly providerStartingLabel?: string | undefined;
  readonly providerStartingDriver?: string | undefined;
}
