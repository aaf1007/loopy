import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

export type BotProjectThreadStatus =
  | "unavailable"
  | "starting"
  | "working"
  | "needs_answer"
  | "needs_approval"
  | "failed"
  | "stopped"
  | "done"
  | "idle";

/** What a bot's Home card says about a project thread it launched. Questions come first. */
export function botProjectThreadStatus(
  shell: Pick<
    EnvironmentThreadShell,
    "runtime" | "hasPendingApprovals" | "hasPendingUserInput" | "deletedAt"
  > | null,
): BotProjectThreadStatus {
  if (shell === null || shell.deletedAt !== null) return "unavailable";
  if (shell.hasPendingUserInput) return "needs_answer";
  if (shell.hasPendingApprovals) return "needs_approval";
  switch (shell.runtime?.status) {
    case "preparing":
    case "queued":
    case "starting":
      return "starting";
    case "running":
    case "waiting":
      return "working";
    case "failed":
      return "failed";
    case "interrupted":
    case "cancelled":
    case "rolled_back":
      return "stopped";
    case "completed":
      return "done";
    default:
      return "idle";
  }
}
