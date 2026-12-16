import { t } from "../strings";
import type {
  ConnectionCatalogEntry,
  SupervisorConnectionState,
} from "@t3tools/client-runtime/connection";

import type { LocalServerDiscovery } from "./localServer.ts";

/** What the webview may show. Never holds a credential. */
export type LoopyConnectionStatus =
  | { readonly phase: "unavailable"; readonly reason: "untrusted-workspace" | "remote-window" }
  | { readonly phase: "storage-error"; readonly detail: string }
  | { readonly phase: "no-server"; readonly detail: string }
  | { readonly phase: "not-connected" }
  | { readonly phase: "connecting" }
  | { readonly phase: "connected"; readonly label: string }
  | { readonly phase: "interrupted"; readonly detail: string; readonly retryAt: number | null }
  | { readonly phase: "sign-in-required"; readonly detail: string }
  | { readonly phase: "incompatible"; readonly detail: string };

export type LoopyConnectionAction = "connect" | "retry" | "disconnect";

export interface LoopyConnectionView {
  readonly status: LoopyConnectionStatus;
  readonly actions: ReadonlyArray<LoopyConnectionAction>;
}

export const OPEN_LOOPY_DETAIL = "Loopy is not running on this computer. Open Loopy, then retry.";
const REJECTED_DETAIL = "Loopy's local server record is not usable. Restart Loopy, then retry.";
const OTHER_SERVER_DETAIL =
  "A different server answers where Loopy was. Restart Loopy, then retry.";

export function discoveryStatus(discovery: LocalServerDiscovery | null): LoopyConnectionStatus {
  if (discovery === null) return { phase: "connecting" };
  switch (discovery._tag) {
    case "Found":
      return { phase: "not-connected" };
    case "NotRunning":
      return { phase: "no-server", detail: t(OPEN_LOOPY_DETAIL) };
    case "Rejected":
      return { phase: "no-server", detail: t(REJECTED_DETAIL) };
  }
}

const INTERRUPTED_DETAIL = "The connection to Loopy was interrupted. Reconnecting.";
const SIGN_IN_DETAIL =
  "Loopy no longer accepts this VS Code session. Connect again with a new pairing code.";

export const incompatibleStatus = (serverUpdateRequired: boolean | undefined) =>
  ({
    phase: "incompatible",
    detail: serverUpdateRequired
      ? t("Update Loopy to connect from VS Code.")
      : t("This version of Loopy does not work with this extension. Update the extension."),
  }) satisfies LoopyConnectionStatus;

/**
 * The saved environment's state, as the shared supervisor reports it. Copy is fixed: runtime
 * errors can carry addresses and socket URLs, which never reach the webview.
 */
export function savedEnvironmentStatus(
  entry: ConnectionCatalogEntry,
  state: SupervisorConnectionState,
): LoopyConnectionStatus {
  if (entry.serverUpdateRequired === true || entry.unsupportedReason !== undefined) {
    return incompatibleStatus(entry.serverUpdateRequired);
  }
  const failure = state.lastFailure;
  switch (state.phase) {
    case "connected":
      return { phase: "connected", label: entry.target.label };
    case "connecting":
    case "available":
      return { phase: "connecting" };
    case "backoff":
    case "offline":
      return failure?._tag === "ConnectionTransientError" &&
        failure.reason === "endpoint-unavailable"
        ? { phase: "no-server", detail: t(OPEN_LOOPY_DETAIL) }
        : { phase: "interrupted", detail: t(INTERRUPTED_DETAIL), retryAt: state.retryAt };
    case "blocked": {
      if (failure?._tag !== "ConnectionBlockedError") {
        return { phase: "interrupted", detail: t(INTERRUPTED_DETAIL), retryAt: null };
      }
      switch (failure.reason) {
        case "authentication":
        case "permission":
          return { phase: "sign-in-required", detail: t(SIGN_IN_DETAIL) };
        case "unsupported":
          return incompatibleStatus(failure.serverUpdateRequired);
        case "configuration":
          return failure.serverUpdateRequired === true
            ? incompatibleStatus(true)
            : { phase: "no-server", detail: t(OTHER_SERVER_DETAIL) };
      }
    }
  }
}

export function allowedActions(
  status: LoopyConnectionStatus,
  hasSavedEnvironment: boolean,
): ReadonlyArray<LoopyConnectionAction> {
  const disconnect: ReadonlyArray<LoopyConnectionAction> = hasSavedEnvironment
    ? ["disconnect"]
    : [];
  switch (status.phase) {
    case "unavailable":
      return [];
    case "storage-error":
      return ["retry"];
    case "no-server":
    case "interrupted":
    case "incompatible":
      return ["retry", ...disconnect];
    case "not-connected":
      return ["connect"];
    case "sign-in-required":
      return ["connect", ...disconnect];
    case "connecting":
    case "connected":
      return disconnect;
  }
}
