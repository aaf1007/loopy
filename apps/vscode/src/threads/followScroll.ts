import type { TimelineUpdatePatch } from "./timeline.ts";

export type FollowScrollMode = "following" | "reading-history";

export interface FollowScrollState {
  readonly threadKey: string | null;
  readonly mode: FollowScrollMode;
  readonly isAtBottom: boolean;
  readonly anchorItemId: string | null;
  readonly unreadItemCount: number;
  readonly hasNewOutput: boolean;
  readonly showJumpToLatest: boolean;
}

export interface FollowScrollEffect {
  readonly scrollToBottom: boolean;
  readonly preserveAnchor: boolean;
}

export interface FollowScrollTransition {
  readonly state: FollowScrollState;
  readonly effect: FollowScrollEffect;
}

export type FollowScrollEvent =
  | { readonly type: "thread-changed"; readonly threadKey: string | null }
  | {
      readonly type: "user-scroll";
      readonly isAtBottom: boolean;
      readonly anchorItemId: string | null;
    }
  | {
      readonly type: "timeline-update";
      readonly threadKey: string;
      readonly patch: TimelineUpdatePatch;
    }
  | { readonly type: "jump-to-latest" };

const NO_EFFECT: FollowScrollEffect = {
  scrollToBottom: false,
  preserveAnchor: false,
};

export function createFollowScrollState(threadKey: string | null = null): FollowScrollState {
  return {
    threadKey,
    mode: "following",
    isAtBottom: true,
    anchorItemId: null,
    unreadItemCount: 0,
    hasNewOutput: false,
    showJumpToLatest: false,
  };
}

function patchHasTailGrowth(
  patch: Extract<TimelineUpdatePatch, { readonly kind: "patch" }>,
): boolean {
  if (patch.appendedItems.length > 0) return true;
  if (patch.textDeltas.some((delta) => delta.textDelta.length > 0)) return true;
  return patch.updatedItems.some(
    (item) =>
      item.kind === "assistant-message" ||
      item.kind === "reasoning" ||
      item.kind === "tool-summary" ||
      item.kind === "request" ||
      item.kind === "notice",
  );
}

/**
 * Pure state machine governing live output following vs reading older history.
 * Follows new output while the reader is at the bottom, preserves reading position
 * during older history loads and background streaming, and surfaces Jump to latest.
 */
export function reduceFollowScroll(
  state: FollowScrollState,
  event: FollowScrollEvent,
): FollowScrollTransition {
  switch (event.type) {
    case "thread-changed": {
      const next = createFollowScrollState(event.threadKey);
      return {
        state: next,
        effect: {
          scrollToBottom: event.threadKey !== null,
          preserveAnchor: false,
        },
      };
    }

    case "user-scroll": {
      if (event.isAtBottom) {
        return {
          state: {
            ...state,
            mode: "following",
            isAtBottom: true,
            anchorItemId: null,
            unreadItemCount: 0,
            hasNewOutput: false,
            showJumpToLatest: false,
          },
          effect: NO_EFFECT,
        };
      }
      return {
        state: {
          ...state,
          mode: "reading-history",
          isAtBottom: false,
          anchorItemId: event.anchorItemId,
          showJumpToLatest: state.hasNewOutput || state.unreadItemCount > 0,
        },
        effect: NO_EFFECT,
      };
    }

    case "jump-to-latest":
      return {
        state: {
          ...state,
          mode: "following",
          isAtBottom: true,
          anchorItemId: null,
          unreadItemCount: 0,
          hasNewOutput: false,
          showJumpToLatest: false,
        },
        effect: {
          scrollToBottom: true,
          preserveAnchor: false,
        },
      };

    case "timeline-update": {
      if (event.threadKey !== state.threadKey) {
        return {
          state: createFollowScrollState(event.threadKey),
          effect: {
            scrollToBottom: true,
            preserveAnchor: false,
          },
        };
      }

      const { patch } = event;
      if (patch.kind === "noop") {
        return { state, effect: NO_EFFECT };
      }

      if (patch.kind === "reset") {
        if (state.mode === "following") {
          return {
            state,
            effect: {
              scrollToBottom: true,
              preserveAnchor: false,
            },
          };
        }
        return {
          state: {
            ...state,
            hasNewOutput: true,
            showJumpToLatest: true,
          },
          effect: {
            scrollToBottom: false,
            preserveAnchor: true,
          },
        };
      }

      const prepended = patch.prependedItems.length > 0;
      const tailGrew = patchHasTailGrowth(patch);

      if (prepended) {
        // Loading earlier turns must never jump the reader back to the bottom.
        const unreadItemCount =
          state.mode === "reading-history"
            ? state.unreadItemCount + patch.appendedItems.length
            : state.unreadItemCount;
        const hasNewOutput = state.mode === "reading-history" && (state.hasNewOutput || tailGrew);
        return {
          state: {
            ...state,
            unreadItemCount,
            hasNewOutput,
            showJumpToLatest:
              state.mode === "reading-history" && (hasNewOutput || unreadItemCount > 0),
          },
          effect: {
            scrollToBottom: false,
            preserveAnchor: true,
          },
        };
      }

      if (!tailGrew) {
        return { state, effect: NO_EFFECT };
      }

      if (state.mode === "following") {
        return {
          state,
          effect: {
            scrollToBottom: true,
            preserveAnchor: false,
          },
        };
      }

      const unreadItemCount = state.unreadItemCount + patch.appendedItems.length;
      return {
        state: {
          ...state,
          unreadItemCount,
          hasNewOutput: true,
          showJumpToLatest: true,
        },
        effect: {
          scrollToBottom: false,
          preserveAnchor: false,
        },
      };
    }
  }
}
