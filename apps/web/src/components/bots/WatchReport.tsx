import { formatWatchTime } from "@t3tools/client-runtime/bot-jobs";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  ProjectWatch,
  ProjectWatchReport,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import { useState } from "react";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { useGT } from "gt-react";
import { useQuietThreadShell } from "~/state/entities";
import { Button } from "../ui/button";
import { useBriefReasonLabels } from "./BriefResults";
import { useCanRepair } from "./useProjectRepairs";
import { requestWatch, requestRepair } from "./usePrivateFix";

function Source({
  source,
  plan,
  reason,
  open,
}: {
  source: ScopedThreadRef;
  plan: ProjectWatch;
  reason: string;
  open: (id: ThreadId) => void;
}) {
  const gt = useGT();
  const row = useQuietThreadShell(source);
  if (
    !row ||
    row.deletedAt ||
    row.archivedAt ||
    row.bot?.home ||
    row.lineage?.sideChat ||
    row.projectId !== plan.projectId
  )
    return <span className="text-xs">{gt("Project thread unavailable")}</span>;
  return (
    <button
      type="button"
      className="cursor-pointer rounded-md py-1 text-start text-sm hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:py-3"
      onClick={() => open(source.threadId)}
    >
      {row.title} · {reason}
    </button>
  );
}

export function WatchReport({
  thread,
  plan,
  report,
  onOpenThread,
}: {
  thread: ScopedThreadRef;
  plan: ProjectWatch;
  report: ProjectWatchReport;
  onOpenThread: (id: ThreadId) => void;
}) {
  const gt = useGT();
  const canRepair = useCanRepair(thread.environmentId);
  const labels = useBriefReasonLabels();
  const { activity, file } = report;
  const submit = useAtomCommand(serverEnvironment.watchProjectAction, { reportFailure: false });
  const [dismissing, setDismissing] = useState(false);
  const [failed, setFailed] = useState(false);
  const dismiss = async () => {
    if (dismissing) return;
    setDismissing(true);
    const result = await submit({
      environmentId: thread.environmentId,
      input: {
        action: "dismiss",
        id: plan.id,
        revision: plan.revision,
        deliveredAt: report.deliveredAt,
      },
    });
    setDismissing(false);
    setFailed(result._tag === "Failure");
  };
  return (
    <section
      aria-label={gt("Daily report")}
      className="grid w-full max-w-[24.375rem] min-w-0 gap-2 rounded-bubble bg-(--conversation-bubble) p-3 text-sm wrap-anywhere sm:px-4.25 sm:py-4"
    >
      <div>
        <h3 className="font-medium">
          {plan.projectTitle} · {gt("Daily report")}
        </h3>
        <time className="text-xs" dateTime={report.deliveredAt}>
          {formatWatchTime(plan, report.deliveredAt)} · {plan.timeZone}
        </time>
      </div>
      {activity ? (
        <>
          <p>
            {gt("{total} need attention · {working} working", {
              total: activity.total,
              working: activity.working,
            })}
          </p>
          {activity.items.map(({ threadId, reason }) => (
            <Source
              key={threadId}
              source={scopeThreadRef(thread.environmentId, threadId)}
              plan={plan}
              reason={labels[reason]}
              open={onOpenThread}
            />
          ))}
        </>
      ) : (
        <p>{gt("Project activity unavailable.")}</p>
      )}
      {file !== "none" && plan.check && (
        <div className="grid gap-1">
          <code className="text-xs">{plan.check.path}</code>
          {typeof file === "string" ? (
            file === "missed" ? (
              gt("File check missed its time window.")
            ) : file === "interrupted" ? (
              gt("File check interrupted.")
            ) : (
              gt("File check unavailable.")
            )
          ) : (
            <span>
              {file.passed
                ? gt("File check passed at {time}", { time: formatWatchTime(plan, file.checkedAt) })
                : gt("File check failed at {time}", {
                    time: formatWatchTime(plan, file.checkedAt),
                  })}{" "}
              · {file.revision.slice(0, 8)}
            </span>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {plan.check && typeof file === "object" && !file.passed && canRepair && (
          <Button
            size="pill"
            variant="inverse"
            onClick={() => requestRepair(thread, { id: plan.id, deliveredAt: report.deliveredAt })}
          >
            {gt("Prepare repair request")}
          </Button>
        )}
        <Button size="pill" variant="outline" onClick={() => requestWatch(thread)}>
          {gt("Manage daily check")}
        </Button>
        <Button size="pill" variant="ghost" disabled={dismissing} onClick={() => void dismiss()}>
          {gt("Dismiss report")}
        </Button>
      </div>
      {failed && (
        <p role="alert">
          {gt("This request changed or is no longer available. Review the current result.")}
        </p>
      )}
    </section>
  );
}
