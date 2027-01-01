import { use, type ReactNode } from "react";
import { View } from "react-native";

import type { ReplyBubbleProps } from "./MessageBubble.types";
import { MarkdownImageAvailableWidthContext } from "./ThreadMarkdownImage";

const REPLY_MAX_WIDTH = 0.9;
const BUBBLE_HORIZONTAL_PADDING = 12.25;
const BUBBLE_VERTICAL_PADDING = 8.75;

export function useReplyWidth(percentWidth: boolean) {
  const availableWidth = use(MarkdownImageAvailableWidthContext);
  const width = Math.floor(availableWidth * REPLY_MAX_WIDTH);
  const maxWidth = percentWidth ? (`${REPLY_MAX_WIDTH * 100}%` as const) : width;
  return { width, maxWidth };
}

export function ReplyBubbleSurface(props: ReplyBubbleProps & { readonly overlay?: ReactNode }) {
  const { color } = props;
  const { width, maxWidth } = useReplyWidth(props.percentWidth);
  return (
    <View
      className="min-w-0 self-start rounded-[20px]"
      style={{
        ...(props.botChat && { borderRadius: 18, borderBottomLeftRadius: 6 }),
        ...(props.press && { minWidth: 46, minHeight: 46, justifyContent: "center" }),
        backgroundColor: color,
        maxWidth,
        ...(props.wide ? { width: maxWidth } : null),
      }}
    >
      {props.overlay}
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
