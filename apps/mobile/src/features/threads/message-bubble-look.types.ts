import type { NativeMarkdownTextStyle } from "../../native/SelectableMarkdownText.types";

export interface MessageBubbleLook {
  readonly nativeTextStyle: NativeMarkdownTextStyle;
  readonly bubbleColor: string;
  /** "Show full message", drawn inside the bubble. */
  readonly actionColor: string;
  /** Attachment names inside the bubble, where the app's text color would not read. */
  readonly labelColor?: string;
}

export interface ThreadBubbleLooks {
  /** The person's own messages. */
  readonly own: MessageBubbleLook;
  readonly reply: {
    readonly nativeTextStyle: NativeMarkdownTextStyle;
    readonly bubbleColor: string;
    readonly typingDotColor: string;
  };
  /** Code, tables and images standing between a reply's bubbles. */
  readonly replyCard: { readonly nativeTextStyle: NativeMarkdownTextStyle };
}

export interface MessageStatusInput {
  readonly own: boolean;
  readonly newestOwn: boolean;
  /** "in-fold" while the row under the message already says it is pending. */
  readonly delivery: "delivered" | "pending" | "in-fold";
  readonly showsActions: boolean;
  readonly time: string;
  readonly pendingLabel: string;
  readonly deliveredLabel: string;
}

export interface MessageGapInput {
  readonly endsGroup: boolean;
  readonly groupedWithNext: boolean;
}
