import type { ReactNode } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import type {
  MessageBubbleProps,
  MessageTimeLineProps,
  ReplyBubbleProps,
  ReplyTimeProps,
  ThreadTypingRowProps,
} from "./MessageBubble.types";
import { ReplyBubbleSurface } from "./ReplyBubbleSurface";
import { ThreadThinkingRow } from "./thread-work-log";

export type { BubblePress } from "./MessageBubble.types";

export function MessageBubble(props: MessageBubbleProps) {
  return (
    <View
      className="min-w-0 rounded-[20px]"
      style={[{ backgroundColor: props.color }, props.style]}
    >
      {props.children}
    </View>
  );
}

export function ReplyPieces(props: { readonly children: ReactNode }) {
  return props.children;
}

export function ReplyBubble(props: ReplyBubbleProps) {
  return props.botChat ? <ReplyBubbleSurface {...props} /> : props.children;
}

export function ReplyCard(props: Pick<ReplyBubbleProps, "children" | "percentWidth">) {
  return props.children;
}

export function ReplyTime(props: ReplyTimeProps) {
  return (
    <Text className="font-t3-medium text-xs tabular-nums text-foreground-secondary">
      {props.time}
    </Text>
  );
}

export function MessageTimeLine(_props: MessageTimeLineProps) {
  return null;
}

export function ThreadTypingRow(props: ThreadTypingRowProps) {
  return (
    <ThreadThinkingRow
      rowSizing={props.rowSizing}
      iconSubtleColor={props.iconSubtleColor}
      {...(props.label === undefined ? {} : { label: props.label })}
      providerStartingLabel={props.providerStartingLabel}
      providerStartingDriver={props.providerStartingDriver}
    />
  );
}
