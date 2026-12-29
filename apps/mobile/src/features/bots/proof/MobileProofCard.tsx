import { jobActionKey } from "@t3tools/client-runtime/bot-jobs";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  fixRunning,
  type EnvironmentId,
  type FixAction,
  type FixJob,
  type FixResult,
  type ThreadId,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { Menu } from "../../../components/ui/Menu";
import { Notice } from "../../../components/ui/Notice";
import { useDeadlinePassed } from "../../../lib/clock";
import { cn } from "../../../lib/cn";
import { serverEnvironment } from "../../../state/server";
import {
  Actions,
  ApprovalReceipt,
  CardFrame,
  Code,
  Disclosure,
  HostUnavailable,
  WorkerHeading,
  WorkerLink,
} from "./CardParts";
import { CheckoutChecks, CheckoutSummary } from "./CheckoutEvidence";
import { TryCheckout } from "./TryCheckout";
import { useHostAction, useHostReady } from "./useHostAction";

type ActionName = Exclude<FixAction["action"], "propose">;

export interface MobileProofCardProps {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly result: FixResult;
  readonly threadId: ThreadId | null;
  readonly onOpenThread: (threadId: ThreadId) => void;
  readonly onReturn: () => void;
  readonly homeName?: string | undefined;
  readonly onRefresh: () => void;
}

export function MobileProofCard(props: MobileProofCardProps) {
  const ready = useHostReady(props.environmentId, serverEnvironment.privateFixAction);
  if (!ready) return <HostUnavailable />;
  return <Card key={jobActionKey(props.result.job)} {...props} />;
}

function Card(props: MobileProofCardProps) {
  const gt = useGT();
  const { environmentId, label, result, onRefresh } = props;
  const { job, proof } = result;
  const { run, pending } = useHostAction(
    environmentId,
    serverEnvironment.privateFixAction,
    onRefresh,
  );
  const [failure, setFailure] = useState<{ action: ActionName; message: string } | null>(null);
  // The question names one result. Another device can replace that result while it is open.
  const [changing, setChanging] = useState<number | null>(null);
  const [section, setSection] = useState<{ revision: number; id: "checks" | "scope" } | null>(null);
  const act = async (action: ActionName) => {
    const answer = await run({ action, jobId: job.jobId, revision: job.revision });
    if (!answer) return;
    setChanging(null);
    if (answer._tag === "Success") return setFailure(null);
    const cause = squashAtomCommandFailure(answer);
    const code = typeof cause === "object" && cause && "code" in cause ? cause.code : null;
    setFailure({
      action,
      message:
        action === "stop"
          ? gt("Couldn’t confirm the stop. Check the worker or try again.")
          : code === "offline"
            ? gt("Chromium is unavailable on this host. No checkout can be verified.")
            : gt("This request changed or is no longer available. Review the current result."),
    });
  };
  const here = job.threadId !== null && job.threadId === props.threadId;
  const active = fixRunning(job.phase);
  const proposed = job.phase === "proposed";
  const expired = useDeadlinePassed(proposed ? Date.parse(job.expiresAt) : null);
  const confirmed = (job.phase === "verified" || job.phase === "kept") && proof !== null;
  const needsReview =
    job.phase === "failed" || job.phase === "stale" || job.phase === "unavailable";
  const retryable =
    !result.planInactive &&
    !active &&
    !proposed &&
    job.phase !== "stopped" &&
    job.baselineId !== null;
  const canRepair = retryable && job.access === "repair";
  const confirming = canRepair && changing === job.revision;
  const secondary = [
    ...(job.phase === "verified" && proof && job.access === "repair"
      ? [{ id: "keep", title: gt("Keep locally") }]
      : []),
    ...(retryable ? [{ id: "rerun", title: gt("Recheck") }] : []),
    ...(canRepair ? [{ id: "change", title: gt("Request changes") }] : []),
    ...(!active && (!proposed || expired) ? [{ id: "dismiss", title: gt("Dismiss") }] : []),
  ] as Array<{ id: "keep" | "rerun" | "change" | "dismiss"; title: string }>;
  const details = [
    { id: "checks", title: gt("Checks and changes") },
    { id: "scope", title: gt("Scope and worktree") },
  ];
  const expanded = confirmed && section?.revision === job.revision ? section.id : null;
  const closeDetails = confirmed ? () => setSection(null) : undefined;
  const choose = (id: string) => {
    if (id === "checks" || id === "scope") {
      setSection({ id, revision: job.revision });
      return;
    }
    const choice = secondary.find((item) => item.id === id)?.id;
    if (choice === "change") setChanging(job.revision);
    else if (choice) void act(choice);
  };
  return (
    <CardFrame here={here}>
      <WorkerHeading
        environmentId={environmentId}
        worker={job.worker}
        name={job.preparedByPlan ? gt("Morning plan") : job.workerName}
        projectTitle={job.projectTitle}
      >
        {confirmed ? (
          <Menu
            accessible
            accessibilityRole="button"
            accessibilityLabel={gt("Checkout actions")}
            actions={[...details, ...secondary]}
            onPressAction={({ nativeEvent }) => choose(nativeEvent.event)}
          >
            <Pressable className="min-h-[44px] min-w-[44px] items-center justify-center active:opacity-70 android:min-h-[48px] android:min-w-[48px]">
              <SymbolView name="ellipsis" size={18} tintColorClassName="accent-icon-muted" />
            </Pressable>
          </Menu>
        ) : null}
      </WorkerHeading>
      <View className="flex-row items-center gap-1.5">
        {confirmed || needsReview ? (
          <SymbolView
            name={confirmed ? "checkmark.circle" : "exclamationmark.triangle"}
            size={16}
            tintColorClassName={
              confirmed ? "accent-adaptive-emerald-600-400" : "accent-warning-foreground"
            }
          />
        ) : null}
        <Text
          accessibilityLiveRegion="polite"
          className={cn(
            "min-w-0 shrink font-t3-medium",
            confirmed && "text-adaptive-emerald-600-400",
            needsReview && "text-warning-foreground",
          )}
        >
          <FixStatus result={result} expired={expired} />
        </Text>
      </View>
      {job.preparedByPlan && (
        <Text textRole="caption" className="text-foreground-muted">
          {gt("Local checkout check · No model used")}
        </Text>
      )}
      <ApprovalReceipt device={job.approvedByDevice} />
      <Reason job={job} />
      {result.planInactive && (
        <Text textRole="footnote">
          {gt("This plan has changed or ended. You can still review the result.")}
        </Text>
      )}
      {proof ? <CheckoutSummary proof={proof} access={job.access} /> : null}
      {!proof && job.lastCheck ? (
        <Text textRole="caption" className="text-foreground-muted">
          {gt("Last recorded check · {time} · {revision}", {
            time: new Date(job.lastCheck.finishedAt).toLocaleString(),
            revision: job.lastCheck.revision.slice(0, 10),
          })}
        </Text>
      ) : null}
      {proposed ? <Limits job={job} label={label} proposed /> : null}
      <Actions>
        {proposed && !expired ? (
          <>
            <Button
              label={gt("Approve once")}
              tone="contrast"
              disabled={pending}
              onPress={() => void act("approve")}
            />
            <Button
              label={gt("Decline")}
              tone="text"
              disabled={pending}
              onPress={() => void act("decline")}
            />
          </>
        ) : null}
        {active ? (
          <Button
            tone="outline"
            size="inline"
            label={job.phase === "stopping" && job.reason ? gt("Retry stop") : gt("Stop")}
            disabled={pending || (job.phase === "stopping" && !job.reason)}
            onPress={() => void act("stop")}
          />
        ) : null}
        <WorkerLink
          here={here}
          origin={job.origin}
          worker={job.threadId}
          onOpenThread={props.onOpenThread}
          onReturn={props.onReturn}
          homeName={props.homeName}
        />
        {proof ? (
          <TryCheckout
            environmentId={environmentId}
            job={job}
            after={proof.after}
            onRefresh={onRefresh}
          />
        ) : null}
        {confirmed || confirming
          ? null
          : secondary.map((item) => (
              <Button
                key={item.id}
                label={item.title}
                tone={item.id === "rerun" ? "outline" : "text"}
                size="inline"
                disabled={pending}
                onPress={() => choose(item.id)}
              />
            ))}
      </Actions>
      {confirming ? (
        <View className="gap-2">
          <Text textRole="footnote">
            {gt("Restore free shipping at $50 in this worktree and run the same checks?")}
          </Text>
          <Actions>
            <Button
              label={gt("Repair and recheck")}
              tone="contrast"
              disabled={pending}
              onPress={() => void act("repair")}
            />
            <Button label={gt("Cancel")} tone="text" onPress={() => setChanging(null)} />
          </Actions>
        </View>
      ) : null}
      {failure && (failure.action !== "stop" || active) ? (
        <Notice tone="danger" message={failure.message} />
      ) : null}
      {proof && (!confirmed || expanded === "checks") ? (
        <Disclosure label={gt("Checks and changes")} onClose={closeDetails}>
          <CheckoutChecks proof={proof} />
        </Disclosure>
      ) : null}
      {(!confirmed || expanded === "scope") && (
        <Disclosure label={gt("Scope and worktree")} onClose={closeDetails}>
          {proposed ? null : <Limits job={job} label={label} />}
          <Code>{job.workspaceRoot}</Code>
          <Code>{gt("main @ {commit}", { commit: job.baseSha })}</Code>
          <Code>{gt("New worktree · {path}", { path: job.worktreePath })}</Code>
        </Disclosure>
      )}
    </CardFrame>
  );
}

function FixStatus({ result, expired }: { readonly result: FixResult; readonly expired: boolean }) {
  const gt = useGT();
  const { job, proof } = result;
  switch (job.phase) {
    case "proposed":
      return expired ? gt("Approval expired") : gt("Guest shipping");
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
      return proof?.after.failed
        ? gt("{count, plural, one {{count} check failed} other {{count} checks failed}}", {
            count: proof.after.failed,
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

function Reason({ job }: { readonly job: FixJob }) {
  const gt = useGT();
  const reasons = {
    browser: gt("Chromium or a capture was unavailable. The check could not be verified."),
    workspace: gt("The worktree no longer matches the approved fixture."),
    not_reproduced: gt("Was the cart signed out with a $50 subtotal before shipping?"),
    timeout: gt("The run reached its time limit."),
    scope: gt("Access changed. Review the project and worker again."),
  };
  const reason =
    job.reason && job.reason in reasons ? reasons[job.reason as keyof typeof reasons] : null;
  return (
    <>
      {job.phase === "stale" ? (
        <Text textRole="footnote">
          {gt("The old result is out of date. Review any draft before using it.")}
        </Text>
      ) : null}
      {reason ? <Text textRole="footnote">{reason}</Text> : null}
    </>
  );
}

/** What one approval allows. Shown in full before the first approval. */
function Limits(props: {
  readonly job: FixJob;
  readonly label: string;
  readonly proposed?: boolean;
}) {
  const gt = useGT();
  const { job } = props;
  const inspect = job.access === "inspect";
  return (
    <View className="gap-1">
      {props.proposed ? (
        <Text textRole="caption" className="font-t3-medium">
          {gt("Private worktree")} · {inspect ? gt("Read only") : gt("Edit and test")}
        </Text>
      ) : null}
      <Text textRole="caption" className="text-foreground-muted">
        {gt("Replay (dev) · {host} · main @ {commit}", {
          host: props.label,
          commit: job.baseSha.slice(0, 8),
        })}
      </Text>
      <Text textRole="caption">
        {inspect
          ? gt("Inspect checkout.html and test three guest totals. No edits.")
          : gt(
              "Edit only the free shipping condition in checkout.html. Test $49.99, $50 and $50.01 in Chromium.",
            )}
      </Text>
      <Text textRole="caption">
        {gt("One run, up to 2 minutes. No install, commit, push or send.")}
      </Text>
      {props.proposed ? (
        <Text textRole="caption" className="text-foreground-muted">
          {gt("Approve by {time}. Report and attachments stay here.", {
            time: new Date(job.expiresAt).toLocaleTimeString([], {
              hour: "numeric",
              minute: "2-digit",
            }),
          })}
        </Text>
      ) : null}
    </View>
  );
}
