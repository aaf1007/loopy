import { isChatAction, type ChatMessage, type ChatUpdate } from "./chatMessages";
import type { LoopyConnectionView } from "./connection/status";
import type { ReadOnlyThreadsState } from "./threads/controller";
import type { TimelineUpdatePatch } from "./threads/timeline";

export function sidebarState(
  connection: LoopyConnectionView,
  { workspace, activeThread }: ReadOnlyThreadsState,
) {
  return {
    connection,
    kind: workspace.kind,
    live: workspace.freshness === "live" && activeThread.freshness === "live",
    stale: workspace.isStale || activeThread.isStale,
    failed: workspace.subscriptionError !== null || activeThread.subscriptionError !== null,
    checkout: workspace.activeCheckout?.checkoutKey,
    choices: workspace.checkoutCandidates.map(({ checkoutKey, label, detail }) => ({
      checkoutKey,
      label,
      detail,
    })),
    threads: workspace.threads.map(({ threadId, title, status, activityAt }) => ({
      threadId,
      title,
      status,
      activityAt,
    })),
    threadId: activeThread.threadId,
    threadKind: activeThread.kind,
  };
}
export type SidebarState = ReturnType<typeof sidebarState>;
export type SidebarMessage =
  | ChatUpdate
  | { type: "sidebar"; state: SidebarState }
  | { type: "timeline"; update: TimelineUpdatePatch };
export type Workspace =
  | { kind: "local"; name: string }
  | { kind: "empty" | "remote" | "virtual" | "restricted" };

export type ViewMessage =
  | ChatMessage
  | { type: "ready" | "connect" | "retry" | "disconnect" | "back" | "earlier" }
  | { type: "diff"; itemId: string; path: string }
  | { type: "attach-file"; scope: string }
  | { type: "file"; href: string }
  | { type: "open" | "checkout"; id: string };
export type HostMessage = { type: "workspace"; workspace: Workspace };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isViewMessage(value: unknown): value is ViewMessage {
  if (!isObject(value)) return false;
  switch (value.type) {
    case "chat":
      return (
        Object.keys(value).length === 3 &&
        typeof value.scope === "string" &&
        isChatAction(value.action)
      );
    case "diff":
      return (
        Object.keys(value).length === 3 &&
        typeof value.itemId === "string" &&
        typeof value.path === "string" &&
        value.path.length > 0
      );
    case "attach-file":
      return Object.keys(value).length === 2 && typeof value.scope === "string";
    case "file":
      return (
        Object.keys(value).length === 2 &&
        typeof value.href === "string" &&
        value.href.length > 0 &&
        value.href.length <= 8192
      );
    case "open":
    case "checkout":
      return Object.keys(value).length === 2 && typeof value.id === "string" && value.id.length > 0;
    case "ready":
    case "connect":
    case "retry":
    case "disconnect":
    case "back":
    case "earlier":
      return Object.keys(value).length === 1;
    default:
      return false;
  }
}

export function isHostMessage(value: unknown): value is HostMessage {
  if (!isObject(value) || value.type !== "workspace" || Object.keys(value).length !== 2)
    return false;
  const workspace = value.workspace;
  if (!isObject(workspace)) return false;
  switch (workspace.kind) {
    case "local":
      return (
        Object.keys(workspace).length === 2 &&
        typeof workspace.name === "string" &&
        workspace.name.length > 0
      );
    case "empty":
    case "remote":
    case "virtual":
    case "restricted":
      return Object.keys(workspace).length === 1;
    default:
      return false;
  }
}
