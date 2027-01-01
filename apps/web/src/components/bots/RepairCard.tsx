import { attentionFor } from "@t3tools/client-runtime/bot-jobs";
import { ApprovalReceipt, refreshApproval } from "./ApprovalReceipt";
import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  repairJobStatus,
  repairRunActive,
  type RepairItem,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ChevronUpIcon,
  Clock3Icon,
  LockKeyholeIcon,
  CheckCircle2Icon,
  SquareIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useId, useState } from "react";
import { useAssetUrlState } from "~/assets/assetUrls";
import { useDiffPanelStore } from "~/diffPanelStore";
import { useDeadlinePassed } from "~/hooks/useDeadline";
import { cn } from "~/lib/utils";
import { useRightPanelStore } from "~/rightPanelStore";
import { useEnvironment } from "~/state/environments";
import { leadDirectoryAtom } from "~/state/threadLeads";
import { useMessengerShell } from "../ui/sidebar";
import { BotWorkerActions, rememberHandoff } from "../chat/BotWorkerNavigation";
import { Button } from "../ui/button";
import { BotBadge } from "./BotAvatar";
import { WorkerProvider } from "./WorkerProvider";
import { CheckSuggestion } from "./LearnedChecks";
import { useCanLearn } from "./useLearnedChecks";
import { useRepairAction } from "./useProjectRepairs";

function RestrictedStatus({ thread }: { thread: ScopedThreadRef }) {
  const gt = useGT();
  const completed = useAtomValue(leadDirectoryAtom(thread.environmentId), (directory) =>
    directory?.leads.some((lead) => lead.threadId === thread.threadId && lead.completed),
  );
  return completed
    ? gt("This goal is complete. You can still stop this worker.")
    : gt("Worker details are hidden. You can still stop this worker.");
}

function Status({ item, expired }: { item: RepairItem; expired: boolean }) {
  const gt = useGT();
  switch (item.job.phase) {
    case "interrupted":
      return gt("No launch confirmed");
    case "starting":
      return gt("Preparing a private worktree");
    case "pending":
      return expired ? gt("Approval expired") : gt("Needs approval");
    case "dismissed":
      return null;
  }
  switch (item.status) {
    case "completed":
      return gt("Run complete");
    case "failed":
      return gt("Run failed");
    case "interrupted":
    case "cancelled":
      return gt("Stopped");
    case "rolled_back":
      return gt("Rolled back");
    case "waiting":
      return gt("Waiting for you");
    case null:
      return gt("Status unavailable");
    default:
      return gt("Working");
  }
}

export function RepairCard({
  thread,
  item,
  onOpenThread,
  onRefresh,
}: {
  onRefresh?: (() => void) | undefined;
  thread: ScopedThreadRef;
  item: RepairItem;
  onOpenThread: (id: ThreadId) => void;
}) {
  const gt = useGT();
  const { job, status } = item;
  const { environmentId, threadId } = thread;
  const messenger = useMessengerShell();
  const summaryId = useId();
  const [details, setDetails] = useState(false);
  const host = useEnvironment(environmentId);
  const { submit, pending, error } = useRepairAction(environmentId);
  const canKeep = useCanLearn(environmentId);
  const proposed = job.phase === "pending";
  const expired = useDeadlinePassed(proposed ? Date.parse(job.expiresAt) : null);
  const image = proposed && job.screenshot;
  const preview = useAssetUrlState(
    environmentId,
    image ? { _tag: "attachment", attachmentId: image.id } : null,
  );
  const [loaded, setLoaded] = useState<string | null>(null);
  const [broken, setBroken] = useState<string | null>(null);
  const src = preview._tag === "Success" ? preview.url : null;
  const running = job.phase === "starting" || repairRunActive(status);
  const busy = pending || !host || host.connection.phase !== "connected";
  const action = async (name: "stop" | "check" | "keep" | "approve" | "dismiss") => {
    if (name === "keep") {
      if (job.phase === "launched" && job.lastCheck?.passed)
        await submit({ action: name, id: job.id, tested: job.lastCheck });
      return;
    }
    const accepted = await submit({ action: name, id: job.id });
    if (!accepted && name === "approve" && job.phase === "pending")
      refreshApproval(environmentId, job.origin, "repair");
  };
  const stop = (
    <Button size="pill" variant="outline" disabled={busy} onClick={() => action("stop")}>
      {gt("Stop")}
    </Button>
  );
  const issue = error && (
    <p role="alert" className="text-xs text-destructive-foreground">
      {error}
    </p>
  );
  if (job.phase === "restricted" && job.hiddenResult)
    return (
      <div
        className={cn(
          "flex items-center gap-2.5 text-xs leading-relaxed text-muted-foreground",
          messenger &&
            "min-h-16 w-[345px] max-w-full rounded-bubble rounded-bl-md bg-(--chat-tile) py-3 ps-3.5 pe-2 text-(--chat-sub)",
        )}
      >
        <LockKeyholeIcon aria-hidden size={15} className="shrink-0" />
        <span role="status" className="min-w-0 flex-1">
          {job.hiddenResult === "worker"
            ? gt("Result hidden. If the worker chat was archived, restore it to see the result.")
            : gt("Result hidden. Bot or project access changed. Start a new request if needed.")}
        </span>
        {onRefresh && (
          <Button variant="ghost" size="xs" onClick={onRefresh}>
            {gt("Check again")}
          </Button>
        )}
      </div>
    );
  if (job.phase === "restricted")
    return (
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span role="status" className="min-w-0 flex-1">
          {status === "waiting" && (
            <span className="flex items-center gap-1.5 font-medium text-warning-foreground">
              <TriangleAlertIcon aria-hidden className="size-4 shrink-0" />
              {gt("Waiting for you")}
            </span>
          )}{" "}
          <RestrictedStatus thread={thread} />
        </span>
        {stop}
        {issue}
      </div>
    );
  const worker = job.threadId;
  const here = worker === threadId;
  const check = job.check;
  const observation = job.lastCheck;
  const canCheck = check && status === "completed";
  const outcome = canCheck ? observation : undefined;
  const warning = attentionFor(repairJobStatus(item, { expired }) ?? undefined);
  const brief =
    messenger &&
    !check &&
    !job.screenshot &&
    job.origin.kind === "home" &&
    job.phase === "launched" &&
    !here &&
    worker &&
    job.worker &&
    (status === "completed" || (running && status !== "waiting"));
  const learner = job.worker?.id ?? (job.origin.kind === "home" ? job.origin.id : null);
  if (brief && !details && !issue) {
    return (
      <section
        aria-label={gt("Project repair")}
        className="flex w-[345px] max-w-full items-center rounded-bubble rounded-bl-md bg-(--chat-tile) pe-2"
      >
        <button
          type="button"
          aria-label={gt("Open in Code")}
          aria-describedby={summaryId}
          className="flex min-h-16 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-[inherit] py-2.5 ps-3.5 pe-1 text-start hover:bg-(--chat-hover)"
          onClick={(event) => {
            rememberHandoff(thread, event.currentTarget);
            onOpenThread(worker);
          }}
        >
          <BotBadge environmentId={environmentId} id={job.worker.id} size={27} />
          <span id={summaryId} className="min-w-0 flex-1">
            <span className="block truncate text-sm">
              {job.workerName} · {job.projectTitle}
            </span>
            <span className="mt-0.75 flex gap-1 text-xs text-(--chat-faint)">
              <span className="truncate">{job.task}</span>
              <span aria-hidden>·</span>
              <span role="status" className="shrink-0">
                <Status item={item} expired={false} />
              </span>
            </span>
          </span>
        </button>
        {running && (
          <button
            type="button"
            className="messenger-icon"
            aria-label={gt("Stop")}
            disabled={busy}
            onClick={() => void action("stop")}
          >
            <SquareIcon size={13} />
          </button>
        )}
        <button
          type="button"
          aria-label={gt("Details")}
          aria-expanded={false}
          className="messenger-icon"
          onClick={() => setDetails(true)}
        >
          {running ? (
            <Clock3Icon size={16} />
          ) : (
            <CheckCircle2Icon size={16} className="text-(--chat-ink)" />
          )}
        </button>
      </section>
    );
  }
  return (
    <section
      aria-label={gt("Project repair")}
      className={cn(
        "grid min-w-0 gap-2 text-sm wrap-anywhere",
        !here &&
          "w-full max-w-[24.375rem] rounded-bubble bg-(--conversation-bubble) p-3 sm:px-4.25 sm:py-4",
        !here && messenger && "rounded-bl-md bg-(--chat-tile)",
      )}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        {job.worker && <BotBadge environmentId={environmentId} id={job.worker.id} size={22} />}
        <span className="font-medium">{job.workerName ?? job.projectTitle}</span>
        <span className="text-foreground/80">
          · {job.workerName ? job.projectTitle : gt("No bot")}
        </span>
        {brief && (
          <button
            type="button"
            aria-label={gt("Details")}
            aria-expanded
            className="messenger-icon ms-auto"
            onClick={() => setDetails(false)}
          >
            <ChevronUpIcon size={16} />
          </button>
        )}
      </div>
      <div
        role="status"
        className={cn(
          "flex items-center gap-1.5 font-medium",
          outcome?.passed && "text-success-foreground",
          warning && "text-warning-foreground",
        )}
      >
        {outcome?.passed ? (
          <CheckCircle2Icon aria-hidden className="size-4 shrink-0" />
        ) : warning ? (
          <TriangleAlertIcon aria-hidden className="size-4 shrink-0" />
        ) : null}
        {outcome ? (
          outcome.passed ? (
            job.kept ? (
              gt("File check passed · Kept locally")
            ) : (
              gt("File check passed")
            )
          ) : (
            gt("File check failed")
          )
        ) : (
          <Status item={item} expired={expired} />
        )}
      </div>
      <ApprovalReceipt device={job.approvedByDevice} />
      {!here && <p className="whitespace-pre-wrap">{job.task}</p>}
      {image &&
        (src && broken !== src ? (
          <img
            src={src}
            alt={gt("Screenshot")}
            className="max-h-44 max-w-full rounded-lg object-contain"
            onLoad={() => setLoaded(src)}
            onError={() => setBroken(src)}
          />
        ) : (
          <span role="status">
            {preview._tag === "Failure" || broken
              ? gt("Screenshot unavailable")
              : gt("Loading screenshot…")}
          </span>
        ))}
      {proposed && (
        <div className="grid gap-1 text-xs leading-5">
          <p>
            {host?.label ?? environmentId} ·{" "}
            <WorkerProvider environmentId={environmentId} selection={job.modelSelection} />
          </p>
          <p>
            {gt(
              "One supervised run in a private worktree from {commit}. Uncommitted changes stay here.",
              { commit: job.baseSha.slice(0, 8) },
            )}
          </p>
          <p>
            {gt(
              "Your provider may charge for usage and ask for approval. Review the diff before using it.",
            )}
          </p>
          <p>{gt("Approve by {time}", { time: new Date(job.expiresAt).toLocaleString() })}</p>
        </div>
      )}
      {check && (
        <div className="grid gap-1 text-xs leading-5">
          <code>{check.path}</code>
          <span>
            {check.expectation === "contains" ? gt("Must contain") : gt("Must not contain")}{" "}
            <code className="whitespace-pre-wrap">{check.text}</code>
          </span>
          {outcome ? (
            <span className="text-muted-foreground">
              <Status item={item} expired={expired} /> ·{" "}
              {gt("Checked at {time}", { time: new Date(outcome.checkedAt).toLocaleString() })}
            </span>
          ) : observation ? (
            <span>
              {observation.passed
                ? gt("File check passed at {time}", {
                    time: new Date(observation.checkedAt).toLocaleString(),
                  })
                : gt("File check failed at {time}", {
                    time: new Date(observation.checkedAt).toLocaleString(),
                  })}
            </span>
          ) : (
            <span>{gt("File check failed on the starting commit.")}</span>
          )}
        </div>
      )}
      <details className="text-xs">
        <summary className="cursor-pointer py-1.5 pointer-coarse:py-3">
          {gt("Scope and worktree")}
        </summary>
        <div className="grid gap-1 py-1">
          <span>
            {host?.label ?? environmentId} ·{" "}
            <WorkerProvider environmentId={environmentId} selection={job.modelSelection} />
          </span>
          <code>
            {job.modelSelection.instanceId} / {job.modelSelection.model}
          </code>
          <code>{job.workspaceRoot}</code>
          <code>{job.baseSha}</code>
          {job.worktreePath && <code>{job.worktreePath}</code>}
          {job.screenshot && (
            <span>
              {job.screenshot.name} · {job.screenshot.sizeBytes} B
            </span>
          )}
          {observation && (
            <code>
              {gt("Checked file")} · {observation.revision}
            </code>
          )}
        </div>
      </details>
      <div
        className="flex flex-wrap items-center gap-1.5"
        data-repair-approval={(proposed && !expired) || undefined}
      >
        {proposed && !expired && (
          <Button
            size="pill"
            variant="inverse"
            disabled={busy || !!(image && (!src || src !== loaded || broken === src))}
            onClick={() => action("approve")}
          >
            {gt("Approve once")}
          </Button>
        )}
        {running && stop}
        {job.phase === "launched" && worker && !here && (
          <BotWorkerActions
            home={thread}
            worker={scopeThreadRef(environmentId, worker)}
            rememberOrigin={false}
            onOpen={() => onOpenThread(worker)}
          />
        )}
        {here && (
          <Button
            size="pill"
            variant="outline"
            onClick={() => {
              useDiffPanelStore.getState().selectGitScope(thread, "unstaged");
              useRightPanelStore.getState().open(thread, "diff");
            }}
          >
            {gt("Review changes")}
          </Button>
        )}
        {canKeep && outcome?.passed && !job.kept && (
          <Button size="pill" variant="outline" disabled={busy} onClick={() => action("keep")}>
            {gt("Keep locally")}
          </Button>
        )}
        {canCheck && (
          <Button size="pill" variant="outline" disabled={busy} onClick={() => action("check")}>
            {observation ? gt("Recheck") : gt("Check file")}
          </Button>
        )}
        {!running && !here && (
          <Button size="pill" variant="ghost" disabled={busy} onClick={() => action("dismiss")}>
            {proposed && !expired ? gt("Decline") : gt("Dismiss")}
          </Button>
        )}
      </div>
      {issue}
      {outcome && job.kept && learner && (
        <CheckSuggestion environmentId={environmentId} botId={learner} jobId={job.id} />
      )}
    </section>
  );
}
