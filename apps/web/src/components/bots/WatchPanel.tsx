import { nextReportTime, formatWatchTime } from "@t3tools/client-runtime/bot-jobs";
import type {
  EnvironmentId,
  FixOrigin,
  ProjectCheck,
  ProjectId,
  ProjectWatchAction,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { useState } from "react";
import { useEnvironment } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { RevokePlan } from "./RevokePlan";
import { CheckFields, TargetProject, useTargetProject, validCheck } from "./ProjectFields";
import { requestFix } from "./usePrivateFix";
import type { useProjectWatch } from "./useProjectWatch";

export function WatchPanel({
  environmentId,
  owner,
  name,
  projectId,
  watch,
}: {
  environmentId: EnvironmentId;
  owner: FixOrigin;
  name: string;
  projectId: ProjectId | null;
  watch: ReturnType<typeof useProjectWatch>;
}) {
  const gt = useGT();
  const host = useEnvironment(environmentId);
  const target = useTargetProject(environmentId, projectId);
  const [check, setCheck] = useState<ProjectCheck | null>(null);
  const action = useAtomCommand(serverEnvironment.watchProjectAction, { reportFailure: false });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const { data } = watch;
  const plan = data?.kind === "watch" ? data.plan : null;
  const next = nextReportTime(plan);
  const review = plan?.state === "review";
  const paused = plan?.state === "paused";
  const timeZone = plan?.timeZone ?? new Intl.DateTimeFormat().resolvedOptions().timeZone;
  const submit = async (input: ProjectWatchAction) => {
    if (pending) return;
    setPending(true);
    setError(false);
    const result = await action({ environmentId, input });
    setPending(false);
    if (result._tag === "Failure") {
      setError(true);
      watch.retry();
    }
  };
  const decision = (action: "confirm" | "pause" | "resume" | "revoke") => {
    const ref = data?.kind === "ended" ? data : plan;
    if (ref) void submit({ action, id: ref.id, revision: ref.revision });
  };
  return (
    <section
      aria-label={gt("Daily check")}
      className="@container my-2 grid min-w-0 gap-3 rounded-2xl border bg-card p-3 text-sm wrap-anywhere"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.defaultPrevented) {
          e.stopPropagation();
          requestFix(null);
        }
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-medium">
          {gt("Daily check")} · {name}
        </h2>
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={gt("Close")}
          onClick={() => requestFix(null)}
        >
          <XIcon />
        </Button>
      </div>
      {watch.failed ? (
        <div className="flex flex-wrap items-center gap-2" role="alert">
          {gt("Reconnect to this host to check the request.")}
          <Button size="xs" variant="ghost" onClick={watch.retry}>
            {gt("Retry")}
          </Button>
        </div>
      ) : !data ? (
        <p role="status">{gt("Loading…")}</p>
      ) : data.kind === "empty" ? (
        <>
          <p>
            {gt(
              "Get a project update here at 8 AM every day for one week. No coding, model calls or email access.",
            )}
          </p>
          <TargetProject {...target} />
          {!target.projects.length && <p role="status">{gt("Add a project to continue.")}</p>}
          <CheckFields check={check} onChange={setCheck} />
          <div className="flex justify-end">
            <Button
              variant="inverse"
              size="pill"
              disabled={pending || !target.selected || (!!check && !validCheck(check))}
              onClick={() =>
                target.selected &&
                void submit({
                  action: "review",
                  owner,
                  projectId: target.selected.id,
                  timeZone,
                  check,
                })
              }
            >
              {gt("Review daily check")}
            </Button>
          </div>
        </>
      ) : data.kind === "ended" ? (
        <>
          <p>
            {data.reason === "expired"
              ? gt("This daily check expired.")
              : gt("The project or access changed. The daily check ended.")}
          </p>
          <Button
            variant="outline"
            size="pill"
            disabled={pending}
            onClick={() => decision("revoke")}
          >
            {gt("Dismiss")}
          </Button>
        </>
      ) : (
        plan && (
          <>
            <div className="grid gap-1">
              <strong>
                {plan.projectTitle} ·{" "}
                {review ? gt("Needs approval") : paused ? gt("Paused") : gt("Active")}
              </strong>
              {next && (
                <span className="text-xs">
                  {gt("Next report")} · {next} · {plan.timeZone}
                </span>
              )}
              <span className="text-xs">{host?.label ?? environmentId}</span>
              <code className="wrap-anywhere text-xs text-muted-foreground">
                {plan.workspaceRoot}
              </code>
            </div>
            <div className="grid gap-1.5 text-xs leading-5">
              <span>
                {gt(
                  "Read this project’s thread activity daily at 8 AM ({zone}). If the host wakes late, it can still report that day.",
                  { zone: timeZone },
                )}
              </span>
              {plan.check && (
                <div>
                  {gt(
                    "Check one tracked file on the project’s current branch between 7:30 and 7:50 AM. Skip it if the file has local changes or the host misses that window.",
                  )}{" "}
                  <code>{plan.check.path}</code> ·{" "}
                  {plan.check.expectation === "contains"
                    ? gt("Must contain")
                    : gt("Must not contain")}{" "}
                  <code className="whitespace-pre-wrap">{plan.check.text}</code>
                </div>
              )}
              <span>
                {gt(
                  "One attempt per read each day, up to 20 seconds each. No edits, model calls, mail or calendar access. Repairs need separate approval.",
                )}
              </span>
              <span>
                {gt("Ends {time} ({zone}). Pausing clears the last report.", {
                  time: formatWatchTime(plan, plan.expiresAt),
                  zone: timeZone,
                })}
              </span>
              {review && (
                <span>
                  {gt("Approve by {time}", { time: formatWatchTime(plan, plan.reviewUntil) })}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {review ? (
                <Button
                  size="pill"
                  variant="ghost"
                  disabled={pending}
                  onClick={() => decision("revoke")}
                >
                  {gt("Decline")}
                </Button>
              ) : (
                <RevokePlan
                  key={plan.id + ":" + plan.revision}
                  pending={pending}
                  onConfirm={() => decision("revoke")}
                />
              )}
              <Button
                size="pill"
                variant="inverse"
                disabled={pending}
                onClick={() => decision(review ? "confirm" : paused ? "resume" : "pause")}
              >
                {review ? gt("Start daily check") : paused ? gt("Resume") : gt("Pause")}
              </Button>
            </div>
          </>
        )
      )}
      {error && (
        <p role="alert">
          {gt("This request changed or is no longer available. Review the current result.")}
        </p>
      )}
    </section>
  );
}
