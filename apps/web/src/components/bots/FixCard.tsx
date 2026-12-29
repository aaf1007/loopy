import { attentionFor } from "@t3tools/client-runtime/bot-jobs";
import { ApprovalReceipt, refreshApproval } from "./ApprovalReceipt";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  checkoutJobStatus,
  fixRunning,
  type FixJob,
  type FixAction,
  type FixResult,
  type ScopedThreadRef,
  type ThreadId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  CheckCircle2Icon,
  ChevronDownIcon,
  EllipsisIcon,
  FlaskConicalIcon,
  FolderClosedIcon,
  GitBranchIcon,
  ListChecksIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useRef, useState, type ReactNode, type Ref } from "react";
import { useClientSettings } from "~/hooks/useSettings";
import { cn } from "~/lib/utils";
import { formatShortTimestamp } from "~/timestampFormat";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { BotBadge } from "./BotAvatar";
import { useDiffPanelStore } from "~/diffPanelStore";
import { useRightPanelStore } from "~/rightPanelStore";
import { useEnvironment } from "~/state/environments";
import { Button } from "../ui/button";
import { BotWorkerActions } from "../chat/BotWorkerNavigation";
import { CheckSuggestion } from "./LearnedChecks";
import { requestFix, useFixAction } from "./usePrivateFix";
import { CheckoutDiff, FixProof } from "./FixProof";

function FixStatus({ job, proof }: FixResult) {
  const gt = useGT();
  const failed = proof?.after.failed;
  switch (job.phase) {
    case "proposed":
      return gt("Needs approval");
    case "preparing":
      return gt("Preparing a private worktree");
    case "checking":
      return gt("Reproducing the guest total");
    case "repairing":
      return gt("Correcting free shipping");
    case "rechecking":
      return gt("Checking all three totals");
    case "verified":
      return proof
        ? gt("{count} checks passed", { count: proof.after.passed })
        : gt("Checking the result");
    case "reproduced":
      return gt("Reproduced · no edits");
    case "kept":
      return gt("Kept locally");
    case "expired":
      return gt("Approval expired");
    case "stale":
      return gt("Checkout changed · recheck needed");
    case "failed":
      return failed
        ? gt("{count, plural, one {{count} check failed} other {{count} checks failed}}", {
            count: failed,
          })
        : gt("Check did not finish");
    case "stopping":
      return job.reason === "interrupted"
        ? gt("Couldn’t confirm the stop. Check the worker or try again.")
        : gt("Stopping…");
    case "stopped":
      return job.reason === "interrupted" ? gt("Interrupted · work preserved") : gt("Stopped");
    case "unavailable":
      return gt("Evidence unavailable");
    case "dismissed":
      return null;
  }
}
function Scope({
  job,
  host,
  disclosure,
}: {
  job: FixJob;
  host: string;
  disclosure?: Ref<HTMLDetailsElement> | undefined;
}) {
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const proposed = job.phase === "proposed";
  const limits = (
    <>
      <p className="mb-1.5 text-muted-foreground">
        {gt("Replay (dev) · {host} · main @ {commit}", { host, commit: job.baseSha.slice(0, 8) })}
      </p>
      <p>
        {job.access === "inspect"
          ? gt("Inspect checkout.html and test three guest totals. No edits.")
          : gt(
              "Edit only the free shipping condition in checkout.html. Test $49.99, $50 and $50.01 in Chromium.",
            )}
      </p>
      <p className="mt-1 sm:mt-1.5">
        {gt("One run, up to 2 minutes. No install, commit, push or send.")}
      </p>
    </>
  );
  return (
    <div className="min-w-0 wrap-anywhere text-xs leading-4.5 text-foreground/85 sm:leading-5 in-data-checkout-confirmed:not-has-open:hidden">
      {proposed && (
        <>
          <p className="flex items-center gap-1.5 text-caption font-medium text-foreground">
            <GitBranchIcon aria-hidden className="size-3.5 shrink-0" />
            {gt("Private worktree")} ·{" "}
            {job.access === "inspect" ? gt("Read only") : gt("Edit and test")}
          </p>
          {limits}
          <p className="text-muted-foreground">
            {gt("Approve by {time}. Report and attachments stay here.", {
              time: formatShortTimestamp(job.expiresAt, timestampFormat),
            })}
          </p>
        </>
      )}
      <details ref={disclosure} className={cn("mt-1", proposed && "not-open:hidden")}>
        <summary className="min-h-6 cursor-pointer leading-6 pointer-coarse:min-h-11 pointer-coarse:leading-11">
          {gt("Scope and worktree")}
        </summary>
        {!proposed && limits}
        <p className="font-mono">{job.workspaceRoot}</p>
        <p className="font-mono">{gt("main @ {commit}", { commit: job.baseSha })}</p>
        <p>{gt("New worktree · {path}", { path: job.worktreePath })}</p>
      </details>
    </div>
  );
}

export function FixCard({
  thread,
  value,
  onOpenThread,
  compact,
  workerNamedAbove,
}: {
  thread: ScopedThreadRef;
  value: FixResult;
  onOpenThread: (id: ThreadId) => void;
  compact: boolean;
  workerNamedAbove: boolean;
}) {
  const gt = useGT();
  const { job, proof } = value;
  const { environmentId } = thread;
  const host = useEnvironment(environmentId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [change, setChange] = useState(false);
  const command = useFixAction(environmentId);
  const act = async (action: Exclude<FixAction["action"], "propose">) => {
    if (busy) return;
    setBusy(true);
    const message = await command({ action, jobId: job.jobId, revision: job.revision });
    setError(message);
    if (message && action === "approve") refreshApproval(environmentId, job.origin, "checkout");
    setBusy(false);
    setChange(false);
  };
  const active = fixRunning(job.phase);
  const proposed = job.phase === "proposed";
  // Compact only on first display. A later job must not close an open preview.
  const [expanded, setExpanded] = useState(!compact || active || proposed);
  const current = job.phase === "verified" || job.phase === "kept";
  const retryable =
    !value.planInactive && !active && !proposed && job.phase !== "stopped" && job.baselineId;
  const workerId = job.threadId;
  const here = workerId === thread.threadId;
  const confirmed = current && proof;
  const warning = attentionFor(checkoutJobStatus(value) ?? undefined);
  const recheckFirst = job.phase === "stale" && !!retryable;
  const learner = job.worker?.id ?? (job.origin.kind === "home" ? job.origin.id : null);
  const checks = useRef<HTMLDetailsElement>(null);
  const scope = useRef<HTMLDetailsElement>(null);
  const workerBadge = job.worker && (
    <BotBadge environmentId={environmentId} id={job.worker.id} size={23} />
  );
  const workerName = job.preparedByPlan ? gt("Morning plan") : (job.workerName ?? gt("No bot"));
  const namedWorker = job.workerName !== null || job.preparedByPlan;
  const actions = (preview?: ReactNode) =>
    here ? (
      <div className="flex flex-wrap items-center gap-1.5">
        {preview}
        {confirmed && (
          <Button
            size="action"
            variant="action-outline"
            onClick={() => {
              if (checks.current) checks.current.open = true;
            }}
          >
            {gt("See tests")}
            <ListChecksIcon className="size-3.5" aria-hidden />
          </Button>
        )}
      </div>
    ) : workerId ? (
      <BotWorkerActions
        home={thread}
        worker={scopeThreadRef(environmentId, workerId)}
        rememberOrigin={false}
        openVariant={recheckFirst ? "outline" : "inverse"}
        onOpen={() => onOpenThread(workerId)}
      >
        {preview}
      </BotWorkerActions>
    ) : null;
  const moreActions = expanded && confirmed && (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt("Checkout actions")}
            disabled={busy}
          />
        }
      >
        <EllipsisIcon />
      </MenuTrigger>
      <MenuPopup align="end">
        {job.phase === "verified" && job.access === "repair" && (
          <MenuItem onClick={() => void act("keep")}>{gt("Keep locally")}</MenuItem>
        )}
        <MenuItem
          onClick={() => {
            if (checks.current) checks.current.open = true;
          }}
        >
          {gt("Checks and changes")}
        </MenuItem>
        <MenuItem
          onClick={() => {
            if (scope.current) scope.current.open = true;
          }}
        >
          {gt("Scope and worktree")}
        </MenuItem>
        {retryable && <MenuItem onClick={() => void act("rerun")}>{gt("Recheck")}</MenuItem>}
        {retryable && job.access === "repair" && (
          <MenuItem onClick={() => setChange(true)}>{gt("Request changes")}</MenuItem>
        )}
        <MenuItem onClick={() => void act("dismiss")}>{gt("Dismiss")}</MenuItem>
      </MenuPopup>
    </Menu>
  );
  const recheck = retryable && (
    <Button
      size={recheckFirst ? "pill" : "xs"}
      variant={recheckFirst ? "inverse" : "outline"}
      disabled={busy}
      onClick={() => void act("rerun")}
    >
      {gt("Recheck")}
    </Button>
  );
  return (
    <article
      data-checkout-confirmed={confirmed ? "" : undefined}
      aria-label={gt("Guest checkout result")}
      className={cn(
        "grid min-w-0 gap-1.5 text-sm has-[[data-checkout-preview]]:max-w-full has-[details[open]]:max-w-full",
        here
          ? "gap-4"
          : "w-full max-w-[24.375rem] rounded-bubble bg-(--conversation-bubble) p-3 sm:px-4.25 sm:py-4",
      )}
    >
      {proposed ? (
        <div className="flex min-w-0 items-center justify-between gap-2 border-b border-foreground/10 pb-2">
          <span className="shrink-0 text-muted-foreground">{gt("Work with")}</span>
          <span className="flex min-w-0 items-center gap-2 rounded-lg border border-foreground/10 bg-card px-2 py-1 shadow-xs">
            {workerBadge}
            <span className="min-w-0 truncate text-caption font-medium">{workerName}</span>
          </span>
        </div>
      ) : !workerNamedAbove ? (
        <div className="flex min-w-0 items-center gap-1.5">
          {workerBadge}
          <span className="min-w-0 flex-1 truncate text-caption text-muted-foreground">
            <span className="font-medium text-foreground">
              {namedWorker ? workerName : job.projectTitle}
            </span>
            {" · "}
            {here ? gt("Private worktree") : namedWorker ? job.projectTitle : workerName}
          </span>
          {moreActions}
        </div>
      ) : null}
      {proposed && (
        <div className="flex min-w-0 items-center gap-1.5 font-medium">
          <FolderClosedIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 truncate">{job.projectTitle}</span>
          <span className="text-muted-foreground">/</span>
          <span>{gt("Guest shipping")}</span>
        </div>
      )}
      {here && expanded && proof?.after.diff && (
        <CheckoutDiff
          diff={proof.after.diff}
          onReview={() => {
            useDiffPanelStore.getState().selectGitScope(thread, "unstaged");
            useRightPanelStore.getState().open(thread, "diff");
          }}
        />
      )}
      <div className="flex min-w-0 items-center justify-between gap-1.5">
        <button
          type="button"
          className={cn(
            "group/status -mx-1 flex min-h-6 w-fit min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-sm px-1 text-start text-sm font-medium pointer-coarse:min-h-11 focus:ring-2 focus:ring-inset focus:ring-ring",
            confirmed && "text-success-foreground",
            warning && "text-warning-foreground",
          )}
          data-checkout-status={job.jobId}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {confirmed ? (
            <CheckCircle2Icon className="size-3.5 shrink-0" />
          ) : warning ? (
            <TriangleAlertIcon aria-hidden className="size-4 shrink-0" />
          ) : (
            <FlaskConicalIcon className="size-3.5 shrink-0" />
          )}
          <span aria-live="polite">
            <FixStatus {...value} />
          </span>
          <ChevronDownIcon
            className={cn(
              "size-3 shrink-0",
              expanded &&
                "rotate-180 pointer-fine:opacity-0 group-hover/status:opacity-100 group-focus-visible/status:opacity-100",
            )}
          />
        </button>
        {workerNamedAbove && moreActions}
      </div>
      {job.preparedByPlan && (
        <p className="text-xs text-foreground/85">{gt("Local checkout check · No model used")}</p>
      )}
      <ApprovalReceipt device={job.approvedByDevice} />
      {expanded && (
        <>
          {value.planInactive && (
            <p className="text-sm text-foreground/85">
              {gt("This plan has changed or ended. You can still review the result.")}
            </p>
          )}
          {job.phase === "stale" && (
            <p className="text-sm font-medium text-foreground">
              {gt("The old result is out of date. Review any draft before using it.")}
            </p>
          )}
          {job.reason === "browser" && (
            <p>{gt("Chromium or a capture was unavailable. The check could not be verified.")}</p>
          )}
          {job.reason === "workspace" && (
            <p>{gt("The worktree no longer matches the approved fixture.")}</p>
          )}
          {job.reason === "not_reproduced" && (
            <p>{gt("Was the cart signed out with a $50 subtotal before shipping?")}</p>
          )}
          {job.reason === "timeout" && <p>{gt("The run reached its time limit.")}</p>}
          {job.reason === "scope" && (
            <p>{gt("Access changed. Review the project and worker again.")}</p>
          )}
          {proof && (
            <FixProof
              key={proof.after.id}
              proof={proof}
              environmentId={environmentId}
              job={job}
              renderActions={actions}
              worker={here}
              disclosure={checks}
            />
          )}
          {!proof && job.lastCheck && (
            <p className="text-xs">
              {gt("Last recorded check · {time} · {revision}", {
                time: new Date(job.lastCheck.finishedAt).toLocaleString(),
                revision: job.lastCheck.revision.slice(0, 10),
              })}
            </p>
          )}
          {proposed && <Scope job={job} host={host?.label ?? environmentId} disclosure={scope} />}
          {retryable && change && (
            <>
              <p>{gt("Restore free shipping at $50 in this worktree and run the same checks?")}</p>
              <div className="flex flex-wrap gap-1">
                <Button size="xs" variant="ghost" onClick={() => setChange(false)}>
                  {gt("Cancel")}
                </Button>
                <Button size="xs" disabled={busy} onClick={() => void act("repair")}>
                  {gt("Repair and recheck")}
                </Button>
              </div>
            </>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive-foreground">
          {error}
        </p>
      )}

      {proposed && expanded && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <Button size="pill" variant="inverse" disabled={busy} onClick={() => void act("approve")}>
            {gt("Approve once")}
          </Button>
          <Button
            size="pill"
            variant="outline"
            onClick={() => {
              if (scope.current) scope.current.open = !scope.current.open;
            }}
          >
            {gt("Review scope")}
          </Button>
          <Button
            size="pill"
            variant="ghost-muted"
            disabled={busy}
            onClick={() => void act("decline")}
          >
            {gt("Decline")}
          </Button>
        </div>
      )}
      {((!here && !proof && job.threadId) || active || (recheckFirst && expanded)) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {recheckFirst && expanded && recheck}
          {active && (
            <Button
              size="xs"
              variant="outline"
              disabled={busy || (job.phase === "stopping" && !job.reason)}
              onClick={() => void act("stop")}
            >
              {job.phase === "stopping" && job.reason ? gt("Retry stop") : gt("Stop")}
            </Button>
          )}
          {!here && !proof && job.threadId && actions()}
        </div>
      )}
      {expanded && !active && !proposed && !confirmed && (
        <div className="flex flex-wrap items-center gap-1">
          {!recheckFirst && recheck}
          {!retryable && !here && (
            <Button size="xs" variant="outline" onClick={() => requestFix(thread)}>
              {gt("New request")}
            </Button>
          )}
          {retryable && job.access === "repair" && !change && (
            <Button size="xs" variant="ghost" onClick={() => setChange(true)}>
              {gt("Request changes")}
            </Button>
          )}
          <Button size="xs" variant="ghost" disabled={busy} onClick={() => void act("dismiss")}>
            {gt("Dismiss")}
          </Button>
        </div>
      )}
      {expanded && !proposed && (
        <Scope job={job} host={host?.label ?? environmentId} disclosure={scope} />
      )}
      {expanded && proof && job.phase === "kept" && job.access === "repair" && learner && (
        <CheckSuggestion environmentId={environmentId} botId={learner} jobId={job.jobId} />
      )}
    </article>
  );
}
