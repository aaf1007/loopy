import { nextReportTime, formatWatchTime } from "@t3tools/client-runtime/bot-jobs";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentId,
  ProjectWatch,
  ProjectWatchReport,
  ProjectWatchSnapshot,
  ThreadId,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { PlanControls } from "./PlanControls";
import { Keyboard, Modal, Pressable, ScrollView, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SheetCloseButton } from "../../components/ui/SheetHeader";
import { useDeadlinePassed } from "../../lib/clock";
import { useQuietThreadShell } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { useBriefReasons } from "./brief/useBriefReasons";
import { Actions, CardFrame, Code, HostUnavailable } from "./proof/CardParts";
import { useHostAction, useHostReady } from "./proof/useHostAction";

type Watch = Exclude<ProjectWatchSnapshot, { kind: "empty" }>;
type Props = {
  environmentId: EnvironmentId;
  host: string;
  snapshot: Watch;
  onRefresh: () => void;
};

export function DailyControl(props: Props) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const title = gt("Daily check");
  const { snapshot } = props;
  const plan = snapshot.kind === "watch" ? snapshot.plan : null;
  const review = plan?.state === "review";
  const label = review
    ? gt("Review daily check")
    : plan?.state === "paused"
      ? gt("Daily check paused")
      : title;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        className="min-h-[44px] shrink flex-row items-center px-2 active:opacity-70 android:min-h-[48px]"
        onPress={() => {
          Keyboard.dismiss();
          setOpen(true);
        }}
      >
        <Text
          className={
            review
              ? "font-t3-medium text-sm text-warning-foreground"
              : "font-t3-medium text-sm text-foreground"
          }
        >
          {label}
        </Text>
      </Pressable>
      {open && (
        <Modal visible presentationStyle="pageSheet" animationType="slide" onRequestClose={close}>
          <SafeAreaProvider style={{ flex: 1 }}>
            <View
              className="flex-1 bg-sheet-solid"
              accessibilityViewIsModal
              onAccessibilityEscape={close}
            >
              <SafeAreaView style={{ flex: 1 }}>
                <View className="flex-row items-center gap-3 px-4 py-3">
                  <SheetCloseButton accessibilityLabel={gt("Close")} onClose={close} />
                  <Text accessibilityRole="header" textRole="headline">
                    {title}
                  </Text>
                </View>
                <ScrollView contentContainerClassName="w-full max-w-2xl self-center gap-3 px-5 pb-10">
                  <DailyTerms {...props} />
                </ScrollView>
              </SafeAreaView>
            </View>
          </SafeAreaProvider>
        </Modal>
      )}
    </>
  );
}

function DailyTerms({ environmentId, host, snapshot, onRefresh }: Props) {
  const gt = useGT();
  const ready = useHostReady(environmentId, serverEnvironment.watchProjectAction);
  const { run, pending } = useHostAction(
    environmentId,
    serverEnvironment.watchProjectAction,
    onRefresh,
  );
  const [failed, setFailed] = useState(false);
  const plan = snapshot.kind === "watch" ? snapshot.plan : null;
  const ref = snapshot.kind === "watch" ? snapshot.plan : snapshot;
  const review = plan?.state === "review";
  const paused = plan?.state === "paused";
  const next = nextReportTime(plan);
  const expired = useDeadlinePassed(
    plan ? Date.parse(review ? plan.reviewUntil : plan.expiresAt) : null,
  );
  if (!ready) return <HostUnavailable />;
  const decide = async (action: "revoke" | "confirm" | "pause" | "resume") => {
    const result = await run({ action, id: ref.id, revision: ref.revision });
    if (result) setFailed(result._tag === "Failure");
  };
  return (
    <>
      <Text textRole="footnote" className="text-foreground-muted">
        {host}
      </Text>
      {plan && !expired ? (
        <>
          <Text className="font-t3-medium">
            {plan.projectTitle} ·{" "}
            {review ? gt("Needs approval") : paused ? gt("Paused") : gt("Active")}
          </Text>
          {next && (
            <Text>
              {gt("Next report")} · {next} · {plan.timeZone}
            </Text>
          )}
          <Code>{plan.workspaceRoot}</Code>
          <Text>
            {gt(
              "Read this project’s thread activity daily at 8 AM ({zone}). If the host wakes late, it can still report that day.",
              { zone: plan.timeZone },
            )}
          </Text>
          {plan.check && (
            <>
              <Text>
                {gt(
                  "Check one tracked file on the project’s current branch between 7:30 and 7:50 AM. Skip it if the file has local changes or the host misses that window.",
                )}
              </Text>
              <Code>{plan.check.path}</Code>
              <Text>
                {plan.check.expectation === "contains"
                  ? gt("Must contain")
                  : gt("Must not contain")}
              </Text>
              <Code>{plan.check.text}</Code>
            </>
          )}
          <Text>
            {gt(
              "One attempt per read each day, up to 20 seconds each. No edits, model calls, mail or calendar access. Repairs need separate approval.",
            )}
          </Text>
          <Text>
            {gt("Ends {time} ({zone}). Pausing clears the last report.", {
              time: formatWatchTime(plan, plan.expiresAt),
              zone: plan.timeZone,
            })}
          </Text>
          {review && (
            <Text>
              {gt("Approve by {time}", { time: formatWatchTime(plan, plan.reviewUntil) })}
            </Text>
          )}
        </>
      ) : (
        <Text>
          {snapshot.kind === "ended" && snapshot.reason === "unavailable"
            ? gt("The project or access changed. The daily check ended.")
            : gt("This daily check expired.")}
        </Text>
      )}
      {plan && !expired && !review ? (
        <PlanControls
          key={plan.id + ":" + plan.revision}
          disabled={pending}
          onRevoke={() => void decide("revoke")}
        >
          <Button
            disabled={pending}
            tone="contrast"
            label={paused ? gt("Resume") : gt("Pause")}
            onPress={() => void decide(paused ? "resume" : "pause")}
          />
        </PlanControls>
      ) : (
        <Actions>
          {review && !expired && (
            <Button
              disabled={pending}
              tone="contrast"
              label={gt("Start daily check")}
              onPress={() => void decide("confirm")}
            />
          )}
          <Button
            disabled={pending}
            tone="outline"
            label={review && !expired ? gt("Decline") : gt("Dismiss")}
            onPress={() => void decide("revoke")}
          />
        </Actions>
      )}
      {failed && (
        <Text accessibilityRole="alert">
          {gt("This request changed or is no longer available. Review the current result.")}
        </Text>
      )}
    </>
  );
}

function Decision({
  environmentId,
  plan,
  item,
  onOpenThread,
}: {
  environmentId: EnvironmentId;
  plan: ProjectWatch;
  item: NonNullable<ProjectWatchReport["activity"]>["items"][number];
  onOpenThread: (threadId: ThreadId) => void;
}) {
  const gt = useGT();
  const reason = useBriefReasons();
  const target = useQuietThreadShell(scopeThreadRef(environmentId, item.threadId));
  if (
    !target ||
    target.id !== item.threadId ||
    target.environmentId !== environmentId ||
    target.projectId !== plan.projectId ||
    target.archivedAt ||
    target.deletedAt ||
    target.bot?.home ||
    target.lineage?.sideChat
  )
    return <Text textRole="footnote">{gt("Project thread unavailable")}</Text>;
  return (
    <Pressable
      accessibilityRole="button"
      className="min-h-[44px] justify-center android:min-h-[48px]"
      onPress={() => onOpenThread(item.threadId)}
    >
      <Text className="font-t3-medium">
        {target.title} · {reason[item.reason]}
      </Text>
    </Pressable>
  );
}

export function DailyReport({
  environmentId,
  report,
  plan,
  onOpenThread,
  onRefresh,
}: {
  environmentId: EnvironmentId;
  plan: ProjectWatch;
  report: ProjectWatchReport;
  onOpenThread: (threadId: ThreadId) => void;
  onRefresh: () => void;
}) {
  const gt = useGT();
  const { file, activity } = report;
  const ready = useHostReady(environmentId, serverEnvironment.watchProjectAction);
  const { run, pending } = useHostAction(
    environmentId,
    serverEnvironment.watchProjectAction,
    onRefresh,
  );
  const [failed, setFailed] = useState(false);
  if (!ready) return <HostUnavailable />;
  const dismiss = async () => {
    const result = await run({
      action: "dismiss",
      id: plan.id,
      revision: plan.revision,
      deliveredAt: report.deliveredAt,
    });
    if (result) setFailed(result._tag === "Failure");
  };
  return (
    <CardFrame here={false}>
      <Text className="font-t3-medium">
        {plan.projectTitle} · {gt("Daily report")}
      </Text>
      <Text textRole="footnote">
        {formatWatchTime(plan, report.deliveredAt)} · {plan.timeZone}
      </Text>
      {activity ? (
        <>
          <Text>
            {gt("{total} need attention · {working} working", {
              total: activity.total,
              working: activity.working,
            })}
          </Text>
          {activity.items.map((item) => (
            <Decision key={item.threadId} {...{ environmentId, plan, item, onOpenThread }} />
          ))}
        </>
      ) : (
        <Text>{gt("Project activity unavailable.")}</Text>
      )}
      {file !== "none" && (
        <>
          {plan.check && <Code>{plan.check.path}</Code>}
          <Text>
            {typeof file === "object"
              ? file.passed
                ? gt("File check passed at {time}", { time: formatWatchTime(plan, file.checkedAt) })
                : gt("File check failed at {time}", { time: formatWatchTime(plan, file.checkedAt) })
              : file === "missed"
                ? gt("File check missed its time window.")
                : file === "interrupted"
                  ? gt("File check interrupted.")
                  : gt("File check unavailable.")}
          </Text>
          {typeof file === "object" && <Code>{file.revision.slice(0, 8)}</Code>}
        </>
      )}
      <Actions>
        <Button disabled={pending} label={gt("Dismiss report")} onPress={() => void dismiss()} />
      </Actions>
      {failed && (
        <Text accessibilityRole="alert">
          {gt("This request changed or is no longer available. Review the current result.")}
        </Text>
      )}
    </CardFrame>
  );
}
