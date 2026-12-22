import { useAtomValue } from "@effect/atom-react";
import {
  IMPLEMENTATION_REVIEW_PRIORITY_LABELS,
  implementationReviewLabel,
  implementationReviewReason,
  implementationReviewRefusal,
  implementationReviewTone,
  type ImplementationReviewTone,
} from "@t3tools/client-runtime/state/implementation-review";
import { isTerminalSubagentStatus } from "@t3tools/client-runtime/state/subagentRuntime";
import {
  type ImplementationReview,
  type ImplementationReviewer,
  type ImplementationReviewPreview,
  type ImplementationReviewPriority,
  isImplementationReviewOpen,
  type OrchestrationV2Subagent,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { resolveImplementationReviewer } from "@t3tools/shared/implementationReview";
import { pickModelSelection } from "@t3tools/shared/model";
import * as Cause from "effect/Cause";
import { T, useGT, useMessages } from "gt-react";
import { ScanSearchIcon } from "lucide-react";
import { useState } from "react";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import {
  implementationReviewDestinationLabel,
  useImplementationReviewers,
} from "../../implementationReviewers";
import { formatBytes } from "../../lib/formatBytes";
import { cn } from "../../lib/utils";
import { useThreadShell } from "../../state/entities";
import { reviewEnvironment } from "../../state/review";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Alert, AlertAction, AlertDescription } from "../ui/alert";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { ProviderModelPicker } from "./ProviderModelPicker";

const TONE_CLASS: Record<ImplementationReviewTone, string> = {
  active: "text-info",
  clean: "text-success",
  attention: "text-warning-foreground",
  failed: "text-destructive",
  muted: "text-muted-foreground",
};

const PRIORITY_VARIANT = {
  critical: "error",
  high: "error",
  medium: "warning",
  low: "secondary",
} as const satisfies Record<ImplementationReviewPriority, string>;

/** A delegated task's review, beside its row: what it found, or a way to start one. */
export function ImplementationReviewControl(props: {
  readonly parentRef: ScopedThreadRef;
  readonly task: OrchestrationV2Subagent;
}) {
  const { parentRef, task } = props;
  const gt = useGT();
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const supported = useAtomValue(
    serverEnvironment.configValueAtom(parentRef.environmentId),
    (config) => config?.environment.capabilities.implementationReviews === true,
  );
  const canOperate = useAtomValue(
    reviewEnvironment.startImplementationReview.permissionAtom(parentRef.environmentId),
  );
  const readPreview = useAtomCommand(reviewEnvironment.implementationReviewPreview, {
    reportFailure: false,
  });
  const [checked, setChecked] = useState<PreviewState>({ state: "idle" });
  const { review } = task;
  const check = async () => {
    setChecked({ state: "loading" });
    const result = await readPreview({
      environmentId: parentRef.environmentId,
      input: { threadId: parentRef.threadId, taskId: task.id },
    });
    setChecked(
      result._tag === "Success" ? { state: "ready", preview: result.value } : { state: "failed" },
    );
  };
  const reviewable =
    canOperate &&
    task.origin === "app_owned" &&
    task.childThreadId !== null &&
    task.role !== "review" &&
    task.role !== "research" &&
    isTerminalSubagentStatus(task.status);
  if (!supported || (review === undefined && !reviewable)) return null;
  return (
    <>
      <Button
        size="micro"
        variant="ghost-muted"
        className="shrink-0"
        onClick={() => {
          setOpen(true);
          if (reviewable && (review === undefined || !isImplementationReviewOpen(review))) {
            void check();
          }
        }}
      >
        <ScanSearchIcon aria-hidden />
        {review === undefined ? (
          gt("Review changes")
        ) : (
          <span className={TONE_CLASS[implementationReviewTone(review)]}>
            {implementationReviewLabel(review, m)}
          </span>
        )}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup className="max-w-xl">
          {open ? (
            <ReviewDialogContent
              {...props}
              canOperate={canOperate}
              checked={checked}
              onCheck={check}
            />
          ) : null}
        </DialogPopup>
      </Dialog>
    </>
  );
}

interface ReviewDialogContentProps {
  readonly parentRef: ScopedThreadRef;
  readonly task: OrchestrationV2Subagent;
  readonly canOperate: boolean;
  readonly checked: PreviewState;
  /** Reads what a review would share now, which also rechecks the last result. */
  readonly onCheck: () => Promise<void>;
}

function ReviewDialogContent(props: ReviewDialogContentProps) {
  const { parentRef, task } = props;
  const { review } = task;
  const reviewing = review !== undefined && isImplementationReviewOpen(review);
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <T>Review by another provider</T>
        </DialogTitle>
        <DialogDescription>
          <T>
            The reviewer reads this task's changes as text, without tools or access to your files.
            Nothing is fixed, posted or merged for you.
          </T>
        </DialogDescription>
      </DialogHeader>
      {reviewing ? (
        <OpenReview parentRef={parentRef} task={task} review={review} canStop={props.canOperate} />
      ) : (
        <SettledReview {...props} />
      )}
    </>
  );
}

function OpenReview(props: {
  readonly parentRef: ScopedThreadRef;
  readonly task: OrchestrationV2Subagent;
  readonly review: ImplementationReview;
  readonly canStop: boolean;
}) {
  const { parentRef, task, review } = props;
  const gt = useGT();
  const stop = useAtomCommand(reviewEnvironment.stopImplementationReview);
  const [stopping, setStopping] = useState(false);
  const waiting = review.status === "waiting";
  return (
    <>
      <DialogPanel>
        <ReviewOutcome parentRef={parentRef} review={review} />
        <p className="text-sm text-muted-foreground">
          {waiting
            ? gt("Starts when the task finishes. Nothing has been shared yet.")
            : gt("You can close this. The result appears beside the task.")}
        </p>
      </DialogPanel>
      <DialogFooter>
        <Button
          size="sm"
          variant="outline"
          disabled={!props.canStop || stopping}
          onClick={() => {
            setStopping(true);
            void stop({
              environmentId: parentRef.environmentId,
              input: { threadId: parentRef.threadId, taskId: task.id },
            }).then(() => setStopping(false));
          }}
        >
          {waiting ? gt("Skip review") : gt("Stop review")}
        </Button>
      </DialogFooter>
    </>
  );
}

type PreviewState =
  | { readonly state: "idle" | "loading" | "failed" }
  | { readonly state: "ready"; readonly preview: ImplementationReviewPreview };

function SettledReview(props: ReviewDialogContentProps) {
  const { parentRef, task, checked } = props;
  const { environmentId } = parentRef;
  const { review } = task;
  const gt = useGT();
  const m = useMessages();
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const projectId = useThreadShell(parentRef)?.source.projectId ?? null;
  const startReview = useAtomCommand(reviewEnvironment.startImplementationReview, {
    reportFailure: false,
  });
  const [refusal, setRefusal] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [picked, setPicked] = useState<ImplementationReviewer | null>(null);
  const suggested =
    picked ??
    review?.reviewer ??
    (projectId === null ? null : resolveImplementationReviewer(settings, projectId));
  const reviewers = useImplementationReviewers({
    environmentId,
    projectId,
    settings,
    providers,
    selection: suggested,
    task,
  });
  const chosenEntry = reviewers.entries.find((entry) => entry.instanceId === suggested?.instanceId);
  const { moved } = reviewers;
  // Share stays off for an address the user has not accepted, even one that changes in front of them.
  const chosen =
    suggested !== null &&
    moved === null &&
    chosenEntry !== undefined &&
    reviewers.disabledReason(suggested.instanceId, suggested.model) === null
      ? suggested
      : null;
  const shown = moved ?? chosen;
  const address = shown === null ? null : implementationReviewDestinationLabel(settings, shown);
  const pick = (selection: ImplementationReviewer) => {
    setPicked(selection);
    setRefusal(null);
  };
  const start = async (selection: ImplementationReviewer, snapshotId: string) => {
    setStarting(true);
    setRefusal(null);
    const result = await startReview({
      environmentId,
      input: {
        threadId: parentRef.threadId,
        taskId: task.id,
        reviewer: selection,
        snapshotId,
      },
    });
    setStarting(false);
    if (result._tag === "Success") return;
    const reason = implementationReviewRefusal(Cause.squash(result.cause)) ?? "internal";
    setRefusal(implementationReviewReason(reason, m));
    if (reason === "snapshot_changed") await props.onCheck();
  };
  const preview = checked.state === "ready" ? checked.preview : null;

  return (
    <>
      <DialogPanel>
        {review === undefined ? null : <ReviewOutcome parentRef={parentRef} review={review} />}
        {!props.canOperate ? null : preview === null ? (
          <p className="text-sm text-muted-foreground">
            {checked.state === "loading"
              ? gt("Reading the changes…")
              : checked.state === "failed"
                ? gt("The changes could not be read. Try again.")
                : gt("Nothing is sent until you check the changes and start a review.")}
          </p>
        ) : preview.snapshot === null ? (
          <Alert>
            <AlertDescription>
              {implementationReviewReason(preview.blocker ?? "snapshot_failed", m)}
            </AlertDescription>
          </Alert>
        ) : (
          <SharedContent preview={preview} snapshot={preview.snapshot} />
        )}
        {preview?.snapshot && preview.sharedCheckout ? (
          <Alert variant="warning">
            <AlertDescription>
              <T>
                This task shared its folder with the parent thread, so these changes may include
                work from outside the task.
              </T>
            </AlertDescription>
          </Alert>
        ) : null}
        {preview?.snapshot ? (
          reviewers.entries.length === 0 ? (
            <Alert>
              <AlertDescription>
                <T>
                  No other provider can review this task. A reviewer must be able to work without
                  tools and come from a different provider than the one that wrote the changes: a
                  Claude account or a text generator. You can add one in Settings.
                </T>
              </AlertDescription>
            </Alert>
          ) : (
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium">
                <T>Share with</T>
              </span>
              <ProviderModelPicker
                environmentId={environmentId}
                activeInstanceId={chosen?.instanceId ?? reviewers.entries[0]!.instanceId}
                model={chosen?.model ?? ""}
                lockedProvider={null}
                instanceEntries={reviewers.entries}
                modelOptionsByInstance={reviewers.modelOptions}
                triggerAriaLabel={gt("Reviewer")}
                {...(chosen === null ? { triggerLabel: gt("Choose a reviewer") } : {})}
                getModelDisabledReason={reviewers.disabledReason}
                onInstanceModelChange={(instanceId, model) =>
                  pick(reviewers.approve(pickModelSelection(chosen, instanceId, model)))
                }
              />
            </div>
          )
        ) : null}
        {!preview?.snapshot || address === null ? null : moved === null ? (
          <p className="break-words text-xs text-muted-foreground">
            {gt("Sends to {address}.", { address })}
          </p>
        ) : (
          <Alert variant="warning">
            <AlertDescription>
              {gt(
                "{provider} sends to {address}, which is not the address you approved. Nothing is shared until you accept it.",
                { provider: chosenEntry?.displayName ?? moved.instanceId, address },
              )}
            </AlertDescription>
            <AlertAction>
              <Button size="sm" variant="outline" onClick={() => pick(moved)}>
                {gt("Accept address")}
              </Button>
            </AlertAction>
          </Alert>
        )}
        {refusal === null ? null : (
          <Alert variant="error" role="alert">
            <AlertDescription>{refusal}</AlertDescription>
          </Alert>
        )}
      </DialogPanel>
      {!props.canOperate || (preview?.snapshot && reviewers.entries.length === 0) ? null : (
        <DialogFooter>
          {preview?.snapshot ? (
            <Button
              size="sm"
              disabled={starting || chosen === null}
              onClick={() => {
                if (chosen !== null) void start(chosen, preview.snapshot!.id);
              }}
            >
              {chosen === null || chosenEntry === undefined
                ? gt("Share and review")
                : gt("Share with {provider} and review", { provider: chosenEntry.displayName })}
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={checked.state === "loading"}
              onClick={() => void props.onCheck()}
            >
              {gt("Check changes")}
            </Button>
          )}
        </DialogFooter>
      )}
    </>
  );
}

function SharedContent(props: {
  readonly preview: ImplementationReviewPreview;
  readonly snapshot: NonNullable<ImplementationReviewPreview["snapshot"]>;
}) {
  const { preview, snapshot } = props;
  const gt = useGT();
  return (
    <section aria-label={gt("What is shared")} className="flex min-w-0 flex-col gap-1.5">
      <h3 className="text-sm font-medium">
        <T>What is shared</T>
      </h3>
      <p className="text-xs text-muted-foreground">
        {gt(
          "{count, plural, one {{count} changed file} other {{count} changed files}} ({size}) and the task text ({taskSize}). New files are included. Files Git ignores are not.",
          {
            count: snapshot.files,
            size: formatBytes(snapshot.bytes),
            taskSize: formatBytes(preview.taskBytes),
          },
        )}
      </p>
      <ul className="m-0 flex max-h-40 list-none flex-col gap-0.5 overflow-y-auto rounded-md border p-2">
        {preview.files.map((file) => (
          <li key={file.path} className="flex min-w-0 items-baseline gap-2 font-mono text-xs">
            <span className="min-w-0 flex-1 break-all">{file.path}</span>
            <LineCounts {...file} />
          </li>
        ))}
      </ul>
    </section>
  );
}

const LineCounts = (props: { readonly additions: number; readonly deletions: number }) => (
  <span className="shrink-0 tabular-nums">
    <span className="text-success">+{props.additions}</span>{" "}
    <span className="text-destructive">−{props.deletions}</span>
  </span>
);

function ReviewOutcome(props: {
  readonly parentRef: ScopedThreadRef;
  readonly review: ImplementationReview;
}) {
  const { review } = props;
  const gt = useGT();
  const m = useMessages();
  const settings = useEnvironmentSettings(props.parentRef.environmentId);
  const provider = useAtomValue(
    serverEnvironment.providersValueAtom(props.parentRef.environmentId),
    (providers) =>
      providers?.find((candidate) => candidate.instanceId === review.reviewer.instanceId)
        ?.displayName,
  );
  return (
    <section aria-label={gt("Latest review")} className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
        <h3
          aria-live="polite"
          className={cn("text-sm font-medium", TONE_CLASS[implementationReviewTone(review)])}
        >
          {implementationReviewLabel(review, m)}
        </h3>
        <span className="min-w-0 truncate text-xs text-muted-foreground">
          {[
            provider ?? review.reviewer.instanceId,
            review.reviewer.model,
            implementationReviewDestinationLabel(settings, review.reviewer),
          ]
            .filter((part) => part !== null)
            .join(" · ")}
        </span>
      </div>
      {review.reason === undefined ? null : (
        <p className="text-sm text-muted-foreground">
          {implementationReviewReason(review.reason, m)}
          {review.detail === undefined ? null : (
            <span className="block break-words">{review.detail}</span>
          )}
        </p>
      )}
      {review.snapshot === undefined ? null : (
        <p className="text-xs text-muted-foreground">
          {gt("Snapshot {id}: {count, plural, one {{count} file} other {{count} files}}", {
            id: review.snapshot.id.slice(0, 8),
            count: review.snapshot.files,
          })}{" "}
          <LineCounts {...review.snapshot} />
        </p>
      )}
      {review.stale === true ? (
        <Alert variant="warning">
          <AlertDescription>
            <T>The changes are different now, so this result may no longer apply.</T>
          </AlertDescription>
        </Alert>
      ) : null}
      {review.findings === undefined ? null : (
        <ol className="m-0 flex list-none flex-col gap-2">
          {review.findings.map((finding, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- a recorded result never reorders, and findings can repeat
            <li key={index} className="flex min-w-0 flex-col gap-1 rounded-md border p-2.5">
              <span className="flex min-w-0 items-start gap-2">
                <Badge size="sm" variant={PRIORITY_VARIANT[finding.priority]}>
                  {m(IMPLEMENTATION_REVIEW_PRIORITY_LABELS[finding.priority])}
                </Badge>
                <span className="min-w-0 break-words text-sm font-medium">{finding.title}</span>
              </span>
              <span className="break-all font-mono text-xs text-muted-foreground">
                {finding.line === null ? finding.path : `${finding.path}:${finding.line}`}
              </span>
              {finding.detail === "" ? null : (
                <p className="whitespace-pre-wrap break-words text-sm">{finding.detail}</p>
              )}
            </li>
          ))}
        </ol>
      )}
      {review.omittedFindings === undefined ? null : (
        <p className="text-xs text-muted-foreground">
          {gt(
            "{count, plural, one {{count} lower-priority finding is not shown.} other {{count} lower-priority findings are not shown.}}",
            { count: review.omittedFindings },
          )}
        </p>
      )}
    </section>
  );
}
