import type { RunId } from "@t3tools/contracts";
import type { ReactNode } from "react";
import type { ThreadFeedRow } from "../threads/pending-thread-feed";

export interface MobileJobPost {
  id: string;
  createdAt: string;
  workerRun: RunId | null;
  content: ReactNode;
}

export function orderJobPosts(posts: readonly MobileJobPost[], surface: "draft" | "conversation") {
  if (!posts.length) return undefined;
  // A draft opens at the top of its list. An existing chat opens at its most recent message.
  const latest = [...posts].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return surface === "draft" ? latest : latest.reverse();
}

type Row = Pick<ThreadFeedRow, "id" | "createdAt"> &
  (
    | { type: Exclude<ThreadFeedRow["type"], "message"> }
    | { type: "message"; message: { role: string; runId: RunId | null } }
  );

// Match the worker by its original run. In Home, a later reply must never appear to introduce an older job.
export function placeJobPosts(rows: readonly Row[], posts: readonly MobileJobPost[] | undefined) {
  if (!posts?.length) return null;
  const byAnchor = new Map<string | null, ReactNode[]>();
  for (const post of posts) {
    const inRun = post.workerRun
      ? rows.findLastIndex((row) => row.type === "message" && row.message.runId === post.workerRun)
      : -1;
    const timestamp = Date.parse(post.createdAt);
    let key: string | null = null;
    for (const [index, row] of rows.entries()) {
      if (row.type !== "message") continue;
      if (
        row.message.role === "user" &&
        (inRun >= 0 ? index > inRun : Date.parse(row.createdAt) > timestamp)
      )
        break;
      key = row.id;
    }
    const group = byAnchor.get(key);
    if (group) group.push(post.content);
    else byAnchor.set(key, [post.content]);
  }
  return byAnchor;
}
