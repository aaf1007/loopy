import { minuteTick } from "@t3tools/client-runtime/clock";
import { useIsFocused } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { use, useEffect, useSyncExternalStore, type ReactNode } from "react";
import {
  Animated,
  type ColorValue,
  I18nManager,
  Pressable,
  useAnimatedValue,
  View,
} from "react-native";
import Svg, { Path } from "react-native-svg";

import { AppText as Text } from "../../components/ui/AppText";
import { useAppActive, useReduceMotionEnabled } from "../../lib/appState";
import { splitReplyPieces } from "../../lib/replyPieces";
import { TYPING_ROW_HEIGHT } from "./message-bubble-look";
import type {
  BubblePress,
  MessageBubbleProps,
  MessageTimeLineProps,
  ReplyBubbleProps,
  ReplyTimeProps,
  ThreadTypingRowProps,
} from "./MessageBubble.types";
import { calendarDayNumber, messageDay } from "./messageTimestamp";
import { MarkdownImageAvailableWidthContext } from "./ThreadMarkdownImage";
import { startTypingDotSteps, TYPING_DOTS } from "./typing-dot-steps";

export type { BubblePress } from "./MessageBubble.types";

const REPLY_MAX_WIDTH = 0.9;
const BUBBLE_HORIZONTAL_PADDING = 12.25;
const BUBBLE_VERTICAL_PADDING = 8.75;
const TAIL_SIZE = 20;
const TAIL_OVERHANG = 6;
// Drawn for the right side. Its left part lies under the bubble, so no seam shows at the edge.
const TAIL_PATH =
  "M14 0V8C14 13.6 16.2 17.7 19.7 19.5C20.2 19.8 20 20 19.5 20C14.6 20.2 10 18.7 6.5 15.4L0 10V0Z";

function BubbleTail(props: { readonly side: "start" | "end"; readonly color: ColorValue }) {
  const onLeft = (props.side === "start") !== I18nManager.isRTL;
  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        bottom: 0,
        ...(props.side === "start" ? { start: -TAIL_OVERHANG } : { end: -TAIL_OVERHANG }),
        ...(onLeft ? { transform: [{ scaleX: -1 }] } : null),
      }}
    >
      <Svg width={TAIL_SIZE} height={TAIL_SIZE} viewBox="0 0 20 20">
        <Path d={TAIL_PATH} fill={props.color} />
      </Svg>
    </View>
  );
}

// Behind the content rather than around it: as an ancestor it would take the pan from a code
// block's sideways scroll, and links and text selection would have to compete with it.
function BubblePressArea(props: BubblePress) {
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityHint={
        props.expanded
          ? gt("Double tap to hide the message details.")
          : gt("Double tap to show the message details.")
      }
      accessibilityState={{ expanded: props.expanded }}
      className="absolute inset-0"
      onPress={props.onPress}
    />
  );
}

export function MessageBubble(props: MessageBubbleProps) {
  return (
    <View
      className="min-w-0 rounded-[20px]"
      style={[{ backgroundColor: props.color }, props.style]}
    >
      {props.tail ? <BubbleTail side="end" color={props.color} /> : null}
      {props.press ? <BubblePressArea {...props.press} /> : null}
      {props.children}
    </View>
  );
}

export function ReplyPieces(props: { readonly children: ReactNode }) {
  return <View style={{ gap: 3 }}>{props.children}</View>;
}

function useReplyWidth(percentWidth: boolean) {
  const availableWidth = use(MarkdownImageAvailableWidthContext);
  const width = Math.floor(availableWidth * REPLY_MAX_WIDTH);
  const maxWidth = percentWidth ? (`${REPLY_MAX_WIDTH * 100}%` as const) : width;
  return { width, maxWidth };
}

export function ReplyBubble(props: ReplyBubbleProps) {
  const { color } = props;
  const { width, maxWidth } = useReplyWidth(props.percentWidth);
  return (
    <View
      className="min-w-0 self-start rounded-[20px]"
      style={{ backgroundColor: color, maxWidth, ...(props.wide ? { width: maxWidth } : null) }}
    >
      {props.tail ? <BubbleTail side="start" color={color} /> : null}
      {props.press ? <BubblePressArea {...props.press} /> : null}
      <View
        pointerEvents="box-none"
        style={{
          gap: 12,
          paddingHorizontal: BUBBLE_HORIZONTAL_PADDING,
          paddingVertical: BUBBLE_VERTICAL_PADDING,
        }}
      >
        <MarkdownImageAvailableWidthContext value={width - BUBBLE_HORIZONTAL_PADDING * 2}>
          {props.children}
        </MarkdownImageAvailableWidthContext>
      </View>
    </View>
  );
}

export function ReplyCard(props: Pick<ReplyBubbleProps, "children" | "percentWidth">) {
  const { width, maxWidth } = useReplyWidth(props.percentWidth);
  return (
    <View style={{ width: maxWidth }}>
      <MarkdownImageAvailableWidthContext value={width}>
        {props.children}
      </MarkdownImageAvailableWidthContext>
    </View>
  );
}

/** Code, tables and media own their taps, so a reply without prose always shows its time. */
export function ReplyTime(props: ReplyTimeProps) {
  if (!props.revealed && splitReplyPieces(props.markdown).some((piece) => piece.kind === "prose"))
    return null;
  return (
    <Text className="font-t3-medium text-xs tabular-nums text-foreground-secondary">
      {props.time}
    </Text>
  );
}

const currentDay = () => calendarDayNumber();

export function MessageTimeLine(props: MessageTimeLineProps) {
  const gt = useGT();
  const today = useSyncExternalStore(minuteTick.subscribe, currentDay, currentDay);
  const day = messageDay(props.createdAt, today);
  if (day === null) return null;
  const label =
    day.kind === "today" ? gt("Today") : day.kind === "yesterday" ? gt("Yesterday") : day.label;
  // Formatted as of its own day, the message shows only the time.
  const time = props.formatTime(props.createdAt, Date.parse(props.createdAt));
  return (
    <Text className="mb-1.5 mt-1 text-center text-2xs tabular-nums text-foreground-muted">
      <Text className="font-t3-bold text-2xs text-foreground-muted">{label}</Text> {time}
    </Text>
  );
}

function TypingDots(props: { readonly color: ColorValue }) {
  const appIsActive = useAppActive();
  const reducedMotion = useReduceMotionEnabled();
  const screenIsFocused = useIsFocused();
  const progress = useAnimatedValue(TYPING_DOTS, { useNativeDriver: true });
  // A native value stepped on timers, like ShimmeringWorkContent; see
  // docs/internals/16_performance-regressions.md.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- steps the native dot value on timers while visible and active, and stops them on cleanup
  useEffect(() => {
    if (reducedMotion || !appIsActive || !screenIsFocused) {
      progress.setValue(TYPING_DOTS);
      return;
    }
    return startTypingDotSteps(progress);
  }, [appIsActive, progress, reducedMotion, screenIsFocused]);
  return (
    <View className="flex-row items-center" style={{ gap: 4 }}>
      {Array.from({ length: TYPING_DOTS }, (_, dot) => (
        <Animated.View
          key={dot}
          style={{
            width: 8,
            height: 8,
            borderRadius: 4,
            backgroundColor: props.color,
            opacity: progress.interpolate({
              inputRange: [dot - 1, dot, dot + 1],
              outputRange: [0.45, 1, 0.45],
              extrapolate: "clamp",
            }),
          }}
        />
      ))}
    </View>
  );
}

export function ThreadTypingRow(props: ThreadTypingRowProps) {
  const gt = useGT();
  const label = props.providerStartingLabel ?? props.label ?? gt("Thinking");
  const { bubbleColor } = props;
  return (
    <View
      accessible
      accessibilityLabel={label}
      className="flex-row items-center gap-2 px-1"
      style={{ minHeight: TYPING_ROW_HEIGHT }}
    >
      {props.sending ? null : (
        <View
          className="items-center justify-center rounded-full px-3"
          style={{ height: 32, backgroundColor: bubbleColor }}
        >
          <BubbleTail side="start" color={bubbleColor} />
          <TypingDots color={props.dotColor} />
        </View>
      )}
      <Text
        key={props.rowSizing.textSizeKey}
        numberOfLines={1}
        className="min-w-0 shrink text-xs text-foreground-muted"
      >
        {label}
      </Text>
    </View>
  );
}
