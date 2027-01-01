import {
  nextReportTime,
  formatWatchTime,
  matchesMorningItem,
} from "@t3tools/client-runtime/bot-jobs";
import type {
  EnvironmentId,
  FixResult,
  MorningReport,
  MorningReview,
  MorningSnapshot,
  ThreadId,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Keyboard, Modal, Pressable, ScrollView, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SheetCloseButton } from "../../components/ui/SheetHeader";
import { serverEnvironment } from "../../state/server";
import { PlanControls } from "./PlanControls";
import { Actions, CardFrame, Code, HostUnavailable } from "./proof/CardParts";
import { useHostAction, useHostReady } from "./proof/useHostAction";

type Props = {
  environmentId: EnvironmentId;
  label: string;
  plan: MorningReview | NonNullable<MorningSnapshot["restricted"]>;
  report: MorningReport | null;
  results: readonly FixResult[];
  onOpenThread: (threadId: ThreadId) => void;
  onRefresh: () => void;
};

export function MorningControl(props: Props) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const title = props.plan.state === "paused" ? gt("Morning plan paused") : gt("Morning plan");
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
        <Text className="font-t3-medium text-sm text-foreground">{title}</Text>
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
                  <MorningTerms
                    {...props}
                    onOpenThread={(threadId) => {
                      close();
                      props.onOpenThread(threadId);
                    }}
                  />
                </ScrollView>
              </SafeAreaView>
            </View>
          </SafeAreaProvider>
        </Modal>
      )}
    </>
  );
}

function MorningTerms(props: Props) {
  const gt = useGT();
  const { environmentId, plan } = props;
  const ready = useHostReady(environmentId, serverEnvironment.morningDecision);
  const { run, pending } = useHostAction(
    environmentId,
    serverEnvironment.morningDecision,
    props.onRefresh,
  );
  const [failed, setFailed] = useState(false);
  // The next revision arrives on the feed after the reply. Until then the plan shown is out of date.
  const [settled, setSettled] = useState<number | null>(null);
  if (!ready) return <HostUnavailable />;
  const paused = plan.state === "paused";
  const disabled = pending || settled === plan.revision;
  const decide = async (action: "pause" | "revoke") => {
    const { id, revision } = plan;
    const result = await run({ action, id, revision });
    if (!result) return;
    setFailed(result._tag === "Failure");
    if (result._tag === "Success") setSettled(revision);
  };
  return (
    <>
      <Text textRole="footnote" className="text-foreground-muted">
        {props.label}
      </Text>
      {"projectId" in plan ? (
        <Scope {...props} plan={plan} />
      ) : (
        <Text accessibilityRole="alert">
          {gt("Plan details are hidden. To set up a new plan, revoke this one first.")}
        </Text>
      )}
      <PlanControls
        key={plan.id + ":" + plan.revision}
        disabled={disabled}
        onRevoke={() => void decide("revoke")}
      >
        {!paused && (
          <Button
            disabled={disabled}
            tone="contrast"
            label={gt("Pause")}
            onPress={() => void decide("pause")}
          />
        )}
      </PlanControls>
      {failed && (
        <Text accessibilityRole="alert">
          {gt("Couldn’t update this plan. Check its current state before trying again.")}
        </Text>
      )}
    </>
  );
}

function Scope(props: Omit<Props, "plan"> & { plan: MorningReview }) {
  const gt = useGT();
  const { plan, report } = props;
  const automatic = plan.checkoutSetup !== undefined;
  const next = nextReportTime(plan);
  const paused = plan.state === "paused";
  return (
    <>
      <Text className="font-t3-medium">
        {plan.projectTitle} ·{" "}
        {paused ? gt("Paused") : automatic ? gt("Active") : gt("Only when you ask")}
      </Text>
      {next && (
        <Text>
          {gt("Next report")} · {next} · {plan.timeZone}
        </Text>
      )}
      {!paused &&
        (report ? <LatestBrief {...props} report={report} /> : <Text>{gt("No brief yet.")}</Text>)}
      {automatic ? (
        <>
          <Text>
            {gt(
              "Between 7:30 and 7:50 AM ({zone}), this host can spend up to 2 minutes on one guest shipping fix. It edits and tests checkout.html in a private worktree. The brief arrives at 8 AM.",
              { zone: plan.timeZone },
            )}
          </Text>
          <Text>
            {gt(
              "The host must be awake. If it wakes late, it skips the fix and can still deliver that day’s brief.",
            )}
          </Text>
        </>
      ) : (
        <Text>
          {gt("This plan reads only when you ask on your computer. Nothing is scheduled.")}
        </Text>
      )}
      <Text>{gt("Local sample data only. No model calls, and nothing is sent or pushed.")}</Text>
      <Text textRole="footnote" className="text-foreground-muted">
        {plan.source.label}
        {plan.calendar ? ` · ${plan.calendar.label}` : null}
      </Text>
      <Code>{plan.workspaceRoot}</Code>
      <Code>{gt("main @ {commit}", { commit: plan.baseSha.slice(0, 8) })}</Code>
      <Text>
        {gt("Lasts up to seven days. Ends {time} ({zone}).", {
          time: formatWatchTime(plan, plan.expiresAt),
          zone: plan.timeZone,
        })}
      </Text>
      <Text>
        {paused
          ? gt("Resume this plan on your computer. Revoking ends it for good.")
          : automatic
            ? gt(
                "Pausing stops upcoming mornings and any fix in progress, and clears the latest brief. Resume on your computer. Revoking ends the plan for good.",
              )
            : gt(
                "Pausing clears the latest brief and stops new reads. Resume on your computer. Revoking ends the plan for good.",
              )}
      </Text>
    </>
  );
}

/** Counts only. Report titles and replies stay on the computer. */
function LatestBrief({
  plan,
  report,
  results,
  onOpenThread,
}: Pick<Props, "results" | "onOpenThread"> & { plan: MorningReview; report: MorningReport }) {
  const gt = useGT();
  const checkout = results.find(
    ({ job }) => job.threadId && report.items.some((item) => matchesMorningItem(plan, item, job)),
  )?.job.threadId;
  return (
    <CardFrame here={false}>
      <Text className="font-t3-medium">{gt("Latest brief")}</Text>
      <Text textRole="footnote">
        {gt("As of {time}", { time: formatWatchTime(plan, report.observedAt) })}
      </Text>
      <Text>
        {gt("{count, plural, one {{count} report} other {{count} reports}}", {
          count: report.items.length,
        })}
        {plan.calendar
          ? ` · ${gt("{count, plural, one {{count} meeting} other {{count} meetings}}", {
              count: report.meetings.length,
            })}`
          : null}
      </Text>
      {report.limited && <Text>{gt("Some records are missing. These counts may be low.")}</Text>}
      {/* The host also marks an on-demand read after 7:50 as missed. Only an automatic plan had a fix to miss. */}
      {plan.checkoutSetup && report.preparation && (
        <Text>
          {report.preparation === "missed"
            ? gt("The 7:30 to 7:50 AM window passed before a fix could be prepared.")
            : gt("The morning fix was interrupted. It won’t retry.")}
        </Text>
      )}
      <Text textRole="footnote" className="text-foreground-muted">
        {gt("Read the full brief on your computer.")}
      </Text>
      {checkout ? (
        <Actions>
          <Button label={gt("Open checkout")} onPress={() => onOpenThread(checkout)} />
        </Actions>
      ) : null}
    </CardFrame>
  );
}
