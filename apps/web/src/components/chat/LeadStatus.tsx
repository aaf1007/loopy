import type { workerStatus } from "@t3tools/client-runtime/state/threadLeads";
import { leadWorkStatus } from "@t3tools/client-runtime/state/threadLeads";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useGT } from "gt-react";
import { MessageSquareIcon } from "lucide-react";
import { BotBadge } from "../bots/BotAvatar";

export function LeadThreadIcon({ thread }: { thread: EnvironmentThreadShell }) {
  return (
    <span className="grid size-5 shrink-0 place-items-center">
      {thread.bot ? (
        <BotBadge environmentId={thread.environmentId} id={thread.bot.id} size={20} />
      ) : (
        <MessageSquareIcon aria-hidden className="size-3.5 text-muted-foreground" />
      )}
    </span>
  );
}

export function LeadStatus({ thread }: { thread: EnvironmentThreadShell }) {
  const gt = useGT();
  switch (leadWorkStatus(thread)) {
    case "needs-you":
      if (thread.hasPendingApprovals || thread.pendingSubagentRequest === "approval")
        return gt("Review approval");
      if (thread.hasPendingUserInput || thread.pendingSubagentRequest === "user_input")
        return gt("Answer question");
      if (thread.hasActionableProposedPlan) return gt("Review plan");
      return gt("Needs you");
    case "checks-failed":
      return gt("Review failed checks");
    case "failed":
      return gt("Review failure");
    case "working":
      return gt("Working");
    case "done":
      return gt("Done", { $context: "thread work status" });
    case "ready-to-merge":
      return gt("Ready to merge");
    case "ready-for-review":
      return gt("Ready for review");
    case "unknown":
      return gt("No result yet");
  }
}

export function LeadWorkerStatus({ status }: { status: ReturnType<typeof workerStatus> }) {
  const gt = useGT();
  switch (status) {
    case "approval":
      return gt("Review approval");
    case "question":
      return gt("Answer question");
    case "plan":
      return gt("Review plan");
    case "not-started":
      return gt("Didn’t start. Check bot and project access before assigning again.");
    case "unconfirmed":
      return gt("Launch unconfirmed");
    case "failed":
      return gt("Review failure");
    case "interrupted":
      return gt("Interrupted");
    case "cancelled":
      return gt("Cancelled");
    case "rolled_back":
      return gt("Rolled back");
    case "completed":
      return gt("Run complete");
    case "preparing":
      return gt("Preparing worktree");
    case "queued":
      return gt("Queued");
    case "unknown":
      return gt("Status unavailable");
    default:
      return gt("Working");
  }
}
