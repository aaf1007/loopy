import { formatHostTime } from "@t3tools/client-runtime/bot-jobs";
import type { EnvironmentId, WeekdayBrief } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { openBotPanel, openBrief } from "./botPanel";
import { useCanWeekday } from "./useWeekday";

export function WeekdayMessage({
  environmentId,
  brief,
}: {
  environmentId: EnvironmentId;
  brief: WeekdayBrief;
}) {
  const gt = useGT();
  const allowed = useCanWeekday(environmentId);
  const submit = useAtomCommand(serverEnvironment.botsWeekdayChange, { reportFailure: false });
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const { plan, receipt } = brief;
  if (!allowed || !receipt || plan.state !== "active") return null;
  const { dueAt, state, mail, calendar, projects } = receipt;
  const ready = state === "ready" || state === "partial";
  const dismiss = async () => {
    if (pending) return;
    setPending(true);
    const result = await submit({
      environmentId,
      input: { action: "dismiss", id: plan.id, version: plan.version, dueAt },
    });
    setFailed(result._tag === "Failure");
    setPending(false);
  };
  const clock = { hour: "numeric", minute: "2-digit" } as const;
  return (
    <section
      className="flex min-w-0 flex-col items-start wrap-anywhere"
      aria-label={gt("Scheduled brief")}
    >
      <div data-chat-stamp="" className="w-full text-center text-xs">
        <time dateTime={dueAt}>
          {formatHostTime(plan, dueAt, { month: "short", day: "numeric", ...clock })}
        </time>{" "}
        · <bdi>{plan.timeZone}</bdi>
      </div>
      <div
        data-chat-reply=""
        className="rounded-bubble bg-(--conversation-bubble) px-3.5 py-2.5 text-sm"
      >
        <div className="chat-markdown">
          <h3 className="font-semibold">{gt("Morning brief")}</h3>
          {ready && (
            <>
              {mail !== undefined && (
                <div>
                  {gt("Mail")} · {gt("{count} in the last 24 hours", { count: mail })}
                </div>
              )}
              {calendar && (
                <div>
                  {gt("Calendar")} · {calendar.total}
                  {calendar.next && (
                    <>
                      {" "}
                      · {gt("Next at {time}", { time: formatHostTime(plan, calendar.next, clock) })}
                    </>
                  )}
                </div>
              )}
              {projects && (
                <div>
                  {gt("Project activity")} ·{" "}
                  {gt("{total} need attention · {working} working", {
                    total: projects.total,
                    working: projects.working,
                  })}
                </div>
              )}
            </>
          )}
          {state === "running" && <div role="status">{gt("Checking…")}</div>}
          {state === "partial" && (
            <div>{gt("Some results are incomplete. Counts may be low.")}</div>
          )}
          {state === "missed" && <div>{gt("This check missed its time window.")}</div>}
          {state === "interrupted" && (
            <div>{gt("Preparation was interrupted. No automatic retry.")}</div>
          )}
          {state === "failed" && <div>{gt("Could not read the selected sources.")}</div>}
        </div>
      </div>
      <div className="team-calls" data-messenger="work">
        {state !== "running" && (
          <button
            type="button"
            className="team-pill"
            onClick={() => openBrief({ environmentId, botId: plan.id, weekday: plan })}
          >
            {gt("Review sources")}
          </button>
        )}
        <button
          type="button"
          className="team-pill"
          onClick={() => openBotPanel({ environmentId, botId: plan.id, weekday: true })}
        >
          {gt("Routine")}
        </button>
        {state !== "running" && (
          <button
            type="button"
            className="team-pill quiet"
            disabled={pending}
            onClick={() => void dismiss()}
          >
            {gt("Dismiss")}
          </button>
        )}
      </div>
      {failed && (
        <div role="alert" className="text-sm">
          {gt("This request changed or is no longer available. Review the current result.")}
        </div>
      )}
    </section>
  );
}
