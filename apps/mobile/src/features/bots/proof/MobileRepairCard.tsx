import { jobActionKey } from "@t3tools/client-runtime/bot-jobs";
import { useAtomValue } from "@effect/atom-react";
import { resolveProviderInstanceDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  repairJobStatus,
  repairRunActive,
  type EnvironmentId,
  type RepairAction,
  type RepairItem,
  type ThreadId,
} from "@t3tools/contracts";
import { Image } from "expo-image";
import { useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { Notice } from "../../../components/ui/Notice";
import { assetImageSource } from "../../../lib/assetImageSource";
import { useDeadlinePassed } from "../../../lib/clock";
import { useAssetUrlState, type AssetUrlState } from "../../../state/assets";
import { useEnvironmentPresentation } from "../../../state/presentation";
import { environmentServerConfigsAtom, serverEnvironment } from "../../../state/server";
import {
  Actions,
  ApprovalReceipt,
  CardFrame,
  CardStatus,
  Code,
  Disclosure,
  HostUnavailable,
  WorkerHeading,
  WorkerLink,
} from "./CardParts";
import { useHostAction, useHostReady } from "./useHostAction";

type Job = Exclude<RepairItem["job"], { readonly phase: "restricted" }>;
type Screenshot = NonNullable<Job["screenshot"]>;
type ActionName = Exclude<RepairAction["action"], "propose">;

export interface MobileRepairCardProps {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly item: RepairItem;
  readonly threadId: ThreadId | null;
  readonly onOpenThread: (threadId: ThreadId) => void;
  readonly onReturn: () => void;
  readonly homeName?: string | undefined;
  readonly onRefresh: () => void;
}

export function MobileRepairCard(props: MobileRepairCardProps) {
  const ready = useHostReady(props.environmentId, serverEnvironment.repairAction);
  if (!ready) return <HostUnavailable />;
  return <Card key={jobActionKey(props.item.job)} {...props} />;
}

function Card(props: MobileRepairCardProps) {
  const gt = useGT();
  const { environmentId, item, onRefresh } = props;
  const { job, status } = item;
  const { run, pending } = useHostAction(environmentId, serverEnvironment.repairAction, onRefresh);
  const [failure, setFailure] = useState<{ action: ActionName; message: string } | null>(null);
  const running = job.phase === "starting" || job.phase === "restricted" || repairRunActive(status);
  const act = async (action: ActionName) => {
    const tested = job.phase === "launched" ? job.lastCheck : null;
    const result =
      action === "keep"
        ? tested?.passed && (await run({ action, id: job.id, tested }))
        : await run({ action, id: job.id });
    if (!result) return;
    if (result._tag === "Success") return setFailure(null);
    const cause = squashAtomCommandFailure(result);
    const code = typeof cause === "object" && cause && "code" in cause ? cause.code : null;
    setFailure({
      action,
      message:
        code === "unsupported"
          ? gt("Choose a signed-in Codex or Claude model enabled for this project.")
          : action === "stop"
            ? gt("Couldn’t confirm Stop. Open the worker to check its status.")
            : action === "check"
              ? gt("Couldn’t check this file in the original worktree.")
              : gt("This request changed or is no longer available. Review the current result."),
    });
  };
  const stop = (
    <Button label={gt("Stop")} tone="outline" disabled={pending} onPress={() => void act("stop")} />
  );
  // Once the run has ended there is no stop left to confirm.
  const issue =
    failure && (failure.action !== "stop" || running) ? (
      <Notice tone="danger" message={failure.message} />
    ) : null;
  if (job.phase === "restricted" && job.hiddenResult)
    return (
      <CardFrame here={false}>
        <Text textRole="footnote" accessibilityLiveRegion="polite">
          {job.hiddenResult === "worker"
            ? gt("Result hidden. If the worker chat was archived, restore it to see the result.")
            : gt("Result hidden. Bot or project access changed. Start a new request if needed.")}
        </Text>
        <Actions>
          <Button label={gt("Check again")} tone="outline" onPress={onRefresh} />
        </Actions>
      </CardFrame>
    );
  if (job.phase === "restricted")
    return (
      <CardFrame here={false}>
        {status === "waiting" ? (
          <CardStatus status="waiting">{gt("Waiting for you")}</CardStatus>
        ) : null}
        <Text textRole="footnote" accessibilityLiveRegion="polite">
          {gt("Worker details are hidden. You can still stop this worker.")}
        </Text>
        <Actions>{stop}</Actions>
        {issue}
      </CardFrame>
    );
  return (
    <Details
      {...props}
      job={job}
      pending={pending}
      act={(action) => void act(action)}
      stop={running ? stop : null}
      issue={issue}
    />
  );
}

function RunStatus({ item, expired }: { readonly item: RepairItem; readonly expired: boolean }) {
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

function Details(
  props: MobileRepairCardProps & {
    readonly job: Job;
    readonly pending: boolean;
    readonly act: (action: ActionName) => void;
    readonly stop: ReactNode;
    readonly issue: ReactNode;
  },
) {
  const gt = useGT();
  const { environmentId, item, job, pending, act, stop } = props;
  // A proposal has no worker yet, and neither does a chat that has not started.
  const here = job.threadId !== null && job.threadId === props.threadId;
  const proposed = job.phase === "pending";
  const expired = useDeadlinePassed(proposed ? Date.parse(job.expiresAt) : null);
  const { check, lastCheck: observation } = job;
  const { presentation: host } = useEnvironmentPresentation(environmentId);
  const allowed = useAtomValue(serverEnvironment.learnedCheckAction.permissionAtom(environmentId));
  const canKeep = allowed && host?.serverConfig?.environment.capabilities.learnedChecks;
  const canCheck = check !== null && job.phase === "launched" && item.status === "completed";
  const outcome = canCheck ? observation : undefined;
  const screenshot = proposed ? job.screenshot : null;
  const asset = useAssetUrlState(
    environmentId,
    screenshot ? { _tag: "attachment", attachmentId: screenshot.id } : null,
  );
  const [seen, setSeen] = useState<string | null>(null);
  const unseen = screenshot !== null && (asset._tag !== "Success" || seen !== screenshot.id);
  const provider = <Provider environmentId={environmentId} selection={job.modelSelection} />;
  return (
    <CardFrame here={here}>
      <WorkerHeading
        environmentId={environmentId}
        worker={job.worker}
        name={job.workerName}
        projectTitle={job.projectTitle}
      />
      <CardStatus status={repairJobStatus(item, { expired })}>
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
          <RunStatus item={item} expired={expired} />
        )}
      </CardStatus>
      <ApprovalReceipt device={job.approvedByDevice} />
      {here ? null : (
        <Text selectable textRole="footnote">
          {job.task}
        </Text>
      )}
      {screenshot ? (
        <ProposalScreenshot
          environmentId={environmentId}
          screenshot={screenshot}
          asset={asset}
          onSeen={setSeen}
        />
      ) : null}
      {proposed ? (
        <View className="gap-1">
          <Text textRole="caption">
            {props.label} · {provider}
          </Text>
          <Text textRole="caption">
            {gt(
              "One supervised run in a private worktree from {commit}. Uncommitted changes stay here.",
              { commit: job.baseSha.slice(0, 8) },
            )}
          </Text>
          <Text textRole="caption">
            {gt(
              "Your provider may charge for usage and ask for approval. Review the diff before using it.",
            )}
          </Text>
          <Text textRole="caption">
            {gt("Approve by {time}", { time: new Date(job.expiresAt).toLocaleString() })}
          </Text>
        </View>
      ) : null}
      {check ? (
        <View className="gap-1">
          <Code>{check.path}</Code>
          <Text textRole="caption">
            {check.expectation === "contains" ? gt("Must contain") : gt("Must not contain")}{" "}
            <Text className="font-mono">{check.text}</Text>
          </Text>
          <Text textRole="caption" className="text-foreground-muted">
            {outcome ? (
              <>
                <RunStatus item={item} expired={expired} /> ·{" "}
                {gt("Checked at {time}", { time: new Date(outcome.checkedAt).toLocaleString() })}
              </>
            ) : observation ? (
              observation.passed ? (
                gt("File check passed at {time}", {
                  time: new Date(observation.checkedAt).toLocaleString(),
                })
              ) : (
                gt("File check failed at {time}", {
                  time: new Date(observation.checkedAt).toLocaleString(),
                })
              )
            ) : (
              gt("File check failed on the starting commit.")
            )}
          </Text>
        </View>
      ) : null}
      <Disclosure label={gt("Scope and worktree")}>
        <Text textRole="caption">
          {props.label} · {provider}
        </Text>
        <Code>
          {job.modelSelection.instanceId} / {job.modelSelection.model}
        </Code>
        <Code>{job.workspaceRoot}</Code>
        <Code>{job.baseSha}</Code>
        {job.worktreePath ? <Code>{job.worktreePath}</Code> : null}
        {job.screenshot ? (
          <Text textRole="caption">
            {job.screenshot.name} · {job.screenshot.sizeBytes} B
          </Text>
        ) : null}
        {observation ? (
          <Code>
            {gt("Checked file")} · {observation.revision}
          </Code>
        ) : null}
      </Disclosure>
      <Actions>
        {proposed && !expired ? (
          <Button
            label={gt("Approve once")}
            tone="contrast"
            disabled={pending || unseen}
            onPress={() => act("approve")}
          />
        ) : null}
        {stop}
        {job.phase === "launched" ? (
          <WorkerLink
            here={here}
            origin={job.origin}
            worker={job.threadId}
            onOpenThread={props.onOpenThread}
            onReturn={props.onReturn}
            homeName={props.homeName}
          />
        ) : null}
        {canKeep && outcome?.passed && !job.kept ? (
          <Button
            label={gt("Keep locally")}
            tone="outline"
            size="inline"
            disabled={pending}
            onPress={() => act("keep")}
          />
        ) : null}
        {canCheck ? (
          <Button
            label={observation ? gt("Recheck") : gt("Check file")}
            tone="outline"
            size="inline"
            disabled={pending}
            onPress={() => act("check")}
          />
        ) : null}
        {stop === null && !here ? (
          <Button
            label={proposed && !expired ? gt("Decline") : gt("Dismiss")}
            tone="text"
            disabled={pending}
            onPress={() => act("dismiss")}
          />
        ) : null}
      </Actions>
      {props.issue}
    </CardFrame>
  );
}

/** Reports the attachment once its pixels are on screen, and takes it back if they fail. */
function ProposalScreenshot(props: {
  readonly environmentId: EnvironmentId;
  readonly screenshot: Screenshot;
  readonly asset: AssetUrlState;
  readonly onSeen: (id: string | null) => void;
}) {
  const gt = useGT();
  const { environmentId, screenshot, asset, onSeen } = props;
  const resource = { _tag: "attachment" as const, attachmentId: screenshot.id };
  const [broken, setBroken] = useState<string | null>(null);
  const url = asset._tag === "Success" ? asset.url : null;
  if (url === null || url === broken)
    return (
      <Text textRole="footnote" accessibilityLiveRegion="polite" className="text-foreground-muted">
        {asset._tag === "Loading" ? gt("Loading screenshot…") : gt("Screenshot unavailable")}
      </Text>
    );
  return (
    <Image
      accessible
      accessibilityLabel={gt("Screenshot")}
      source={assetImageSource(environmentId, resource, url)}
      contentFit="contain"
      style={{ width: "100%", height: 176, borderRadius: 8 }}
      onLoad={() => onSeen(screenshot.id)}
      onError={() => {
        setBroken(url);
        onSeen(null);
      }}
    />
  );
}

function Provider(props: {
  readonly environmentId: EnvironmentId;
  readonly selection: Job["modelSelection"];
}) {
  const { instanceId, model } = props.selection;
  return useAtomValue(environmentServerConfigsAtom, (configs) => {
    const provider = configs
      .get(props.environmentId)
      ?.providers.find((candidate) => candidate.instanceId === instanceId);
    const name = provider ? resolveProviderInstanceDisplayName(provider) : instanceId;
    return `${name} · ${provider?.models.find(({ slug }) => slug === model)?.name ?? model}`;
  });
}
