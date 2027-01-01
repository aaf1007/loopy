import { repairFeedLocation } from "@t3tools/client-runtime/bot-jobs";
import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  BotSummary,
  FixLocation,
  RepairAction,
  RepairReceipt,
  ThreadId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";

export function useCanRepair(environmentId: EnvironmentId) {
  const host = useEnvironment(environmentId);
  const allowed = useAtomValue(serverEnvironment.repairAction.permissionAtom(environmentId));
  return !!(
    allowed &&
    host?.entry.enabled &&
    host.connection.phase === "connected" &&
    host.serverConfig?.environment.capabilities.projectRepairs
  );
}

export function useProjectRepairs({
  environmentId,
  threadId,
  enabled,
  isLead,
  home,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId | null;
  enabled: boolean;
  isLead: boolean;
  home: BotSummary | null;
}) {
  const allowed = useCanRepair(environmentId);
  // Keep the Stop control while this thread loses its Lead role. Ordinary coding threads need no feed.
  const [seen, setSeen] = useState<string | null>(null);
  const key = threadId && JSON.stringify([environmentId, threadId]);
  const input: FixLocation | null = home
    ? { kind: "home", id: home.id }
    : threadId && (isLead || threadId.startsWith("repair-") || seen === key)
      ? { kind: "thread", threadId }
      : null;
  const query = useEnvironmentQuery(
    enabled && allowed && input
      ? serverEnvironment.repairFeed({ environmentId, input: repairFeedLocation(input) })
      : null,
  );
  const ready = !!(allowed && enabled && input && query.isSuccess && !query.error);
  const items = ready ? (query.data ?? []) : [];
  const unavailable = !!(enabled && key && seen === key && (!allowed || query.error));
  const next = items.length || unavailable ? key : null;
  if (next !== seen && (ready || key !== seen)) setSeen(next);
  const worker = items.find(
    ({ job }) => job.phase !== "restricted" && job.threadId === threadId,
  )?.job;
  const [review, setReview] = useState<{ key: string; id?: string } | null>(null);
  const job = items.length === 1 ? items[0]?.job : undefined;
  const inInbox = !!(
    review &&
    review.key === key &&
    ready &&
    home &&
    job &&
    job.phase !== "restricted" &&
    job.origin.kind === "home" &&
    job.origin.id === home.id &&
    job.origin.revision === home.revision &&
    (!review.id || review.id === job.id)
  );
  if (review && (review.key !== key || !ready || (items.length > 0 && !inInbox))) setReview(null);
  // The feed can arrive before the proposal reply. Attach only the receipt the host confirms.
  async function reviewInInbox(result: Promise<RepairReceipt | false>) {
    if (!key) return;
    const request = { key };
    setReview(request);
    const receipt = await result;
    setReview((current) =>
      current !== request ? current : receipt ? { key, id: receipt.id } : null,
    );
  }
  return {
    items,
    inInbox,
    inboxItem: inInbox && review?.id ? items[0] : undefined,
    reviewInInbox,
    ready,
    unavailable,
    retry: query.refresh,
    origin: worker?.phase === "launched" ? worker.origin : undefined,
  };
}

export function useRepairAction(environmentId: EnvironmentId) {
  const gt = useGT();
  const action = useAtomCommand(serverEnvironment.repairAction, { reportFailure: false });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (input: RepairAction): Promise<RepairReceipt | false> => {
    if (pending) return false;
    setPending(true);
    setError(null);
    const result = await action({ environmentId, input });
    setPending(false);
    if (result._tag === "Success") return result.value;
    const cause = squashAtomCommandFailure(result);
    const code = typeof cause === "object" && cause && "code" in cause ? cause.code : null;
    setError(
      code === "unsupported"
        ? gt("Choose a signed-in Codex or Claude model enabled for this project.")
        : input.action === "stop"
          ? gt("Couldn’t confirm Stop. Open the worker to check its status.")
          : input.action === "check"
            ? gt("Couldn’t check this file in the original worktree.")
            : input.action === "propose" && !input.request.check
              ? gt(
                  "Check that the Git project is available and there’s no request waiting for approval.",
                )
              : input.action === "propose"
                ? gt(
                    "Use a Git project and a tracked text file. Check that the file still matches the starting commit and fails the requested check.",
                  )
                : gt("This request changed or is no longer available. Review the current result."),
    );
    return false;
  };
  return { submit, pending, error };
}
