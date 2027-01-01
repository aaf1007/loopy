import type {
  BotSelection,
  EnvironmentId,
  ProviderApprovalDecision,
  ProviderApprovalOption,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts";
import {
  homeLaunchPrompt,
  launchSourceBot,
  homeLaunchSections,
} from "@t3tools/client-runtime/state/home-launch-approval";
import { fileBasename } from "@t3tools/shared/path";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  type ApprovalResponder,
  FULL_ACCESS_OVERRIDE_QUESTION,
  fullAccessOverrideExplanation,
} from "@t3tools/client-runtime/state/thread-requests";
import { T, useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import type { PendingApproval } from "../../lib/threadActivity";
import { useProjects } from "../../state/entities";
import { useMobileBotAccess } from "../bots/useMobileBotAccess";
import { MobileBotAvatar } from "./MobileBots";

export interface PendingApprovalCardProps {
  readonly thread?: Pick<EnvironmentThreadShell, "id" | "environmentId" | "bot"> &
    Partial<Pick<EnvironmentThreadShell, "projectId">>;
  readonly canOperateThread: boolean;
  readonly approval: PendingApproval;
  readonly respondingApprovalId: RuntimeRequestId | null;
  readonly onRespond: ApprovalResponder;
}

export function PendingApprovalCard(props: PendingApprovalCardProps) {
  const { thread, approval } = props;
  const prompt = homeLaunchPrompt(approval, !!launchSourceBot(thread));
  if (!thread?.bot || !prompt) return <GenericApprovalCard {...props} />;
  return (
    <HomeLaunchApproval
      key={JSON.stringify([thread.environmentId, thread.id, approval.requestId])}
      {...props}
      environmentId={thread.environmentId}
      threadId={thread.id}
      selection={thread.bot}
      prompt={prompt}
    />
  );
}

function ScopeRow({ icon, text }: { icon: AppSymbolName; text: string }) {
  return (
    <View className="min-w-0 flex-row items-start gap-2">
      <SymbolView name={icon} size={16} tintColorClassName="accent-icon-muted" />
      <Text selectable textRole="label" className="min-w-0 flex-1 text-foreground-secondary">
        {text}
      </Text>
    </View>
  );
}

function ProjectFolder({ path }: { path: string }) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const label = gt("Project folder");
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded }}
        onPress={() => setExpanded(!expanded)}
        className="flex-row items-center gap-2 rounded-lg active:bg-subtle"
        style={{ minHeight: 46 }}
      >
        <SymbolView name="folder" size={16} tintColorClassName="accent-icon-muted" />
        <Text textRole="label" className="min-w-0 flex-1 text-foreground-secondary">
          {label} · {fileBasename(path)}
        </Text>
        <SymbolView
          name={expanded ? "chevron.up" : "chevron.down"}
          size={13}
          tintColorClassName="accent-icon-muted"
        />
      </Pressable>
      {expanded && (
        <Text selectable textRole="label" className="text-foreground-secondary">
          {path}
        </Text>
      )}
    </View>
  );
}

function HomeLaunchApproval(
  props: PendingApprovalCardProps & {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly selection: BotSelection;
    readonly prompt: string;
  },
) {
  const gt = useGT();
  const { approval, environmentId } = props;
  const access = useMobileBotAccess(
    environmentId,
    props.selection,
    props.threadId,
    props.thread?.projectId,
  );
  const sections = homeLaunchSections(props.prompt, useProjects(), environmentId);
  const sending = useRef(false);
  const [pending, setPending] = useState<ProviderApprovalDecision | null>(null);
  const [error, setError] = useState<string | null>(null);
  const allowed = props.canOperateThread && access.current;
  const respondingApprovalId = pending === null ? props.respondingApprovalId : approval.requestId;
  if (!sections)
    return (
      <GenericApprovalCard
        {...props}
        canOperateThread={allowed}
        respondingApprovalId={respondingApprovalId}
      />
    );
  const disabled = !allowed || respondingApprovalId === approval.requestId;
  async function respond(decision: ProviderApprovalDecision) {
    if (disabled || sending.current) return;
    sending.current = true;
    setPending(decision);
    setError(null);
    const result = await props.onRespond(approval.requestId, decision);
    // The host can acknowledge before the projection removes this request.
    if (result?._tag === "Success") return;
    sending.current = false;
    setPending(null);
    if (result && !isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(
        failure instanceof Error ? failure.message : gt("Failed to submit approval decision."),
      );
    }
  }
  return (
    <View className="w-full min-w-0 max-w-[390px] self-start gap-3 rounded-[20px] bg-grouped-card p-3.5">
      <View className="flex-row flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
        <Text textRole="footnote" className="font-t3-medium text-warning-foreground">
          <T>Needs approval</T>
        </Text>
        {access.bot ? (
          <View
            accessible
            accessibilityLabel={access.bot.name}
            className="max-w-full flex-row items-center gap-1.5 rounded-xl bg-screen px-2 py-1"
          >
            <MobileBotAvatar bot={access.bot} size={21} />
            <Text textRole="footnote" className="min-w-0 shrink font-t3-medium">
              {access.bot.name}
            </Text>
          </View>
        ) : null}
      </View>
      <View className="gap-1">
        <Text selectable textRole="body" className="font-t3-medium">
          {sections.project.title}
        </Text>
        <Text selectable textRole="footnote">
          {sections.proposal}
        </Text>
      </View>
      <View className="gap-1.5">
        <ScopeRow icon="arrow.branch" text={sections.workspace} />
        <ScopeRow icon="exclamationmark.shield" text={sections.limits} />
        {sections.requiresFullPath || sections.project.workspaceRoot.length <= 36 ? (
          <ScopeRow icon="folder" text={sections.project.workspaceRoot} />
        ) : (
          <ProjectFolder
            key={sections.project.workspaceRoot}
            path={sections.project.workspaceRoot}
          />
        )}
      </View>
      {error ? (
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          textRole="footnote"
          className="text-danger-foreground"
        >
          {error}
        </Text>
      ) : null}
      <View className="flex-row flex-wrap gap-2">
        {approval.options?.map(({ decision, label }) => (
          <Button
            key={decision}
            label={label}
            size="inline"
            tone={decision === "accept" ? "contrast" : "outline"}
            disabled={disabled}
            loading={pending === decision}
            onPress={() => void respond(decision)}
          />
        ))}
      </View>
      {!allowed ? (
        <Text textRole="label" className="text-foreground-muted">
          <T>This connection cannot respond to approvals.</T>
        </Text>
      ) : null}
    </View>
  );
}

function GenericApprovalCard(props: PendingApprovalCardProps) {
  const gt = useGT();
  const m = useMessages();
  const options: ReadonlyArray<ProviderApprovalOption> = props.approval.options ?? [
    { decision: "accept", label: gt("Allow once") },
    { decision: "acceptForSession", label: gt("Allow session") },
    {
      decision: "decline",
      label: gt("Decline", { $context: "verb, rejects the approval request" }),
    },
  ];
  const warning = options.find((option) => option.warning)?.warning;
  const canRespond = props.approval.responseCapability === "live";
  const disabled = !canRespond || props.respondingApprovalId === props.approval.requestId;
  const [explanationOpen, setExplanationOpen] = useState(false);
  return (
    <View className="gap-2.5 rounded-[20px] border border-border bg-card-alt p-4">
      <Text className="font-t3-bold text-2xs uppercase tracking-[1.1px] text-foreground-secondary">
        <T>Approval needed</T>
      </Text>
      <Text className="font-t3-bold text-lg text-foreground">
        {props.approval.appName ?? props.approval.requestKind}
      </Text>
      {props.approval.detail ? (
        <Text className="font-sans text-sm leading-normal text-foreground-secondary">
          {props.approval.detail}
        </Text>
      ) : null}
      {props.approval.reason ? (
        <Text className="font-sans text-xs leading-normal text-warning-foreground">
          {props.approval.reason}
        </Text>
      ) : null}
      {props.approval.fullAccessOverride ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: explanationOpen }}
          onPress={() => setExplanationOpen((open) => !open)}
        >
          <Text className="font-t3-bold text-xs text-foreground-secondary underline">
            {m(FULL_ACCESS_OVERRIDE_QUESTION)}
          </Text>
          {explanationOpen ? (
            <Text className="mt-1 font-sans text-xs leading-normal text-foreground-muted">
              {fullAccessOverrideExplanation(props.approval.fullAccessOverride, m)}
            </Text>
          ) : null}
        </Pressable>
      ) : null}
      {!canRespond ? (
        <Text className="font-sans text-sm leading-5 text-foreground-muted">
          <T>
            The provider process for this request is no longer available. Interrupt or restart the
            run to continue.
          </T>
        </Text>
      ) : null}
      {warning ? (
        <Text className="font-sans text-xs leading-normal text-warning-foreground">{warning}</Text>
      ) : null}
      <View className="gap-2">
        {options.map((option) => (
          <Button
            key={option.decision}
            label={option.label}
            tone={
              option.decision === "accept"
                ? "primary"
                : option.decision === "decline"
                  ? "danger"
                  : "secondary"
            }
            disabled={disabled || !props.canOperateThread}
            onPress={() => void props.onRespond(props.approval.requestId, option.decision)}
            fullWidth
          />
        ))}
      </View>
      {!props.canOperateThread ? (
        <Text className="font-sans text-xs text-foreground-muted">
          <T>This connection cannot respond to approvals.</T>
        </Text>
      ) : null}
    </View>
  );
}
