import { formatHostTime } from "@t3tools/client-runtime/bot-jobs";
import type { EnvironmentId, WeekdayBrief } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { serverEnvironment } from "../../../state/server";
import { Actions, CardFrame } from "../proof/CardParts";
import { useHostAction } from "../proof/useHostAction";

export function MobileWeekdayPost({
  environmentId,
  brief,
  onReview,
  onRefresh,
}: {
  environmentId: EnvironmentId;
  brief: WeekdayBrief;
  onReview: () => void;
  onRefresh: () => void;
}) {
  const gt = useGT();
  const { run, pending } = useHostAction(
    environmentId,
    serverEnvironment.botsWeekdayChange,
    onRefresh,
  );
  const [failed, setFailed] = useState(false);
  const { plan, receipt } = brief;
  if (!receipt || plan.state !== "active") return null;
  const { dueAt, state, mail, calendar, projects } = receipt;
  const ready = state === "ready" || state === "partial";
  const dismiss = async () => {
    const result = await run({ action: "dismiss", id: plan.id, version: plan.version, dueAt });
    if (result) setFailed(result._tag === "Failure");
  };
  const clock = { hour: "numeric", minute: "2-digit" } as const;
  return (
    <CardFrame here={false}>
      <Text textRole="footnote" className="text-foreground-muted">
        {formatHostTime(plan, dueAt, { month: "short", day: "numeric", ...clock })} ·{" "}
        {plan.timeZone}
      </Text>
      <Text accessibilityRole="header" className="font-t3-medium">
        {gt("Morning brief")}
      </Text>
      {ready && mail !== undefined && (
        <Text>
          {gt("Mail")} · {gt("{count} in the last 24 hours", { count: mail })}
        </Text>
      )}
      {ready && calendar && (
        <Text>
          {gt("Calendar")} · {calendar.total}
          {calendar.next && (
            <> · {gt("Next at {time}", { time: formatHostTime(plan, calendar.next, clock) })}</>
          )}
        </Text>
      )}
      {ready && projects && (
        <Text>
          {gt("Project activity")} ·{" "}
          {gt("{total} need attention · {working} working", {
            total: projects.total,
            working: projects.working,
          })}
        </Text>
      )}
      {state === "running" && <Text accessibilityLiveRegion="polite">{gt("Checking…")}</Text>}
      {state === "partial" && <Text>{gt("Some results are incomplete. Counts may be low.")}</Text>}
      {state === "interrupted" && (
        <Text>{gt("Preparation was interrupted. No automatic retry.")}</Text>
      )}
      {state === "missed" && <Text>{gt("This check missed its time window.")}</Text>}
      {state === "failed" && <Text>{gt("Could not read the selected sources.")}</Text>}
      {state !== "running" && (
        <Actions>
          <Button
            tone="contrast"
            label={gt("Review sources")}
            disabled={pending}
            onPress={onReview}
          />
          <Button
            label={gt("Dismiss")}
            tone="text"
            size="inline"
            disabled={pending}
            onPress={() => void dismiss()}
          />
        </Actions>
      )}
      {failed && (
        <Text accessibilityRole="alert">
          {gt("This request changed or is no longer available. Review the current result.")}
        </Text>
      )}
    </CardFrame>
  );
}
