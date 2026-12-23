import { useEffect, useEffectEvent, useRef, useSyncExternalStore } from "react";

import { threadFindEntryId, type ThreadFeedEntry } from "../../lib/threadActivity";
import type { ThreadFeedHistoryControls } from "./thread-feed-history";

// A palette pick opens its thread at a message, and find moves the open thread to its match. The
// thread screen reads the request while it shows that thread, and finishes it once the feed is
// there or the entry cannot be found. A request whose thread never showed lapses, so a later
// plain open does not jump, as on web.
const PENDING_JUMP_MS = 30_000;
let pending: {
  readonly threadKey: string;
  readonly entryId: string;
  readonly at: number;
} | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

export function requestThreadMessageJump(threadKey: string, entryId: string): void {
  pending = { threadKey, entryId, at: Date.now() };
  notify();
}

/** The entry this thread should scroll to, if a palette pick or find asked for one. */
export function pendingThreadMessageJump(threadKey: string): string | null {
  return pending?.threadKey === threadKey && Date.now() - pending.at < PENDING_JUMP_MS
    ? pending.entryId
    : null;
}

export function finishThreadMessageJump(threadKey: string): void {
  if (pending?.threadKey !== threadKey) return;
  pending = null;
  notify();
}

function subscribeThreadMessageJump(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * The requested entry once it is in the feed, for the feed to scroll to. Earlier history loads
 * until it is, and the jump ends when that history fails or runs out.
 */
export function useThreadMessageJump(props: {
  readonly threadKey: string;
  readonly feed: ReadonlyArray<ThreadFeedEntry>;
  readonly ready: boolean;
  readonly historyControls: ThreadFeedHistoryControls | undefined;
}): string | null {
  const { threadKey, feed, ready, historyControls: history } = props;
  const entryId = useSyncExternalStore(subscribeThreadMessageJump, () =>
    pendingThreadMessageJump(threadKey),
  );
  const loaded = entryId !== null && feed.some((entry) => threadFindEntryId(entry) === entryId);
  // History down to the entry in one request; another page if it is not
  // there yet.
  const loadThrough = useEffectEvent(() => {
    if (entryId !== null) history?.onLoadThrough(entryId);
  });
  // An error from before this jump does not end it; only its own failed request does.
  const requestedFor = useRef<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- requests earlier history from the server until the jump target loads, or ends the jump
  useEffect(() => {
    if (entryId === null) requestedFor.current = null;
    if (entryId === null || loaded || !ready || history?.loading) return;
    if (!history?.hasMoreHistory || (history.error !== null && requestedFor.current === entryId)) {
      finishThreadMessageJump(threadKey);
      return;
    }
    requestedFor.current = entryId;
    loadThrough();
  }, [
    entryId,
    history?.error,
    history?.hasMoreHistory,
    history?.loading,
    loaded,
    ready,
    threadKey,
  ]);
  return loaded ? entryId : null;
}
