import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  normalizeProviderAccentColor,
  resolveProviderInstanceDisplayName,
  shouldShowInstanceBadge,
} from "@t3tools/client-runtime/state/provider-instance-display";
import {
  delegatedTaskModelNote,
  resolveSubagentMetadata,
  subagentCardDetail,
} from "@t3tools/client-runtime/state/subagent-display";
import {
  implementationReviewLabel,
  implementationReviewTone,
  type ImplementationReviewTone,
} from "@t3tools/client-runtime/state/implementation-review";
import { formatSubagentEffort } from "@t3tools/client-runtime/state/thread-execution";
import type { EnvironmentId, OrchestrationV2Subagent } from "@t3tools/contracts";
import { msg, T, useMessages, Var } from "gt-react-native";
import type { ReactNode } from "react";
import { useWindowDimensions, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ProviderIcon, ProviderInstanceIcon } from "../../components/ProviderIcon";
import { cn } from "../../lib/cn";
import { useEnvironmentServerConfig, useProject, useThreadShell } from "../../state/entities";
import { SUBAGENT_TONE_TEXT_CLASS, SubagentStatusDot } from "./SubagentStatusDot";
import { MobileAssignmentAvatar } from "./MobileBots";
import { resolveSubagentRowPresentation } from "./threadAgentsPresentation";

type SubagentRowSubagent = Pick<
  OrchestrationV2Subagent,
  | "threadId"
  | "childThreadId"
  | "model"
  | "modelSelection"
  | "role"
  | "modelSource"
  | "reserveCheck"
  | "review"
  | "driver"
  | "providerInstanceId"
  | "title"
  | "prompt"
  | "status"
  | "progress"
  | "result"
  | "remoteChild"
  | "botAssignment"
  | "botPause"
  | "botResultBlocked"
>;

const REVIEW_TONE_CLASS: Record<ImplementationReviewTone, string> = {
  active: SUBAGENT_TONE_TEXT_CLASS.working,
  clean: SUBAGENT_TONE_TEXT_CLASS.completed,
  attention: "text-foreground",
  failed: SUBAGENT_TONE_TEXT_CLASS.failed,
  muted: "text-foreground-muted",
};

export function useStackedSubagentRow() {
  return useWindowDimensions().fontScale > 1.25;
}

export function SubagentRow(props: {
  readonly details?: "collapsed" | "expanded" | undefined;
  readonly environmentId: EnvironmentId;
  readonly subagent: SubagentRowSubagent;
  readonly elapsed: ReactNode;
  readonly inChat?: boolean;
  /** The task runs in a linked environment this app is connected to. */
  readonly canOpenRemote?: boolean;
}) {
  const messages = useMessages();
  const presentation = resolveSubagentRowPresentation(
    props.subagent,
    props.canOpenRemote,
    messages,
  );
  const stacked = useStackedSubagentRow();
  const compact = props.inChat && !!props.subagent.botAssignment?.member;
  const showMetadata = !compact && props.details === undefined;
  const detail =
    !compact || props.subagent.botResultBlocked ? subagentCardDetail(presentation.detail) : null;
  const dot = <SubagentStatusDot tone={presentation.tone} placement="sheet" />;
  const assignment = props.subagent.botAssignment;
  return (
    <View className="flex-row gap-3">
      <View className={stacked ? "pt-4" : "h-5 justify-center"}>
        {assignment?.member ? (
          <MobileAssignmentAvatar environmentId={props.environmentId} assignment={assignment}>
            {dot}
          </MobileAssignmentAvatar>
        ) : (
          dot
        )}
      </View>
      <View className="min-w-0 flex-1 gap-1">
        <View className={cn("min-h-5 flex-row gap-2", stacked ? "items-start" : "items-center")}>
          <View className={cn("min-w-0 flex-1 gap-1.5", !stacked && "flex-row items-baseline")}>
            <Text
              numberOfLines={stacked ? undefined : 1}
              className="min-w-0 shrink font-t3-medium text-sm text-foreground"
            >
              {assignment?.member?.name ?? presentation.title}
            </Text>
            {!stacked && (
              <Text
                accessibilityElementsHidden
                importantForAccessibility="no"
                className="shrink-0 text-xs text-foreground-muted"
              >
                ·
              </Text>
            )}
            <Text
              className={cn(
                "shrink-0 text-xs font-t3-medium",
                SUBAGENT_TONE_TEXT_CLASS[presentation.tone],
              )}
            >
              {presentation.statusLabel}
            </Text>
            {presentation.runsOn !== null ? (
              <Text
                numberOfLines={stacked ? undefined : 1}
                className="shrink text-xs text-foreground-muted"
              >
                <T>
                  on <Var>{presentation.runsOn}</Var>
                </T>
              </Text>
            ) : null}
          </View>
          {!stacked && props.elapsed}
          {presentation.canOpenThread ? (
            <View
              className={stacked ? "pt-5" : undefined}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-subtle" />
            </View>
          ) : null}
        </View>
        {stacked && props.elapsed}
        {presentation.assignmentTitle ? (
          <Text numberOfLines={stacked ? undefined : 2} className="text-xs text-foreground-muted">
            {presentation.assignmentTitle}
          </Text>
        ) : null}
        {showMetadata && (
          <SubagentMetadata environmentId={props.environmentId} subagent={props.subagent} />
        )}
        {props.subagent.review && !props.subagent.botResultBlocked ? (
          <Text
            numberOfLines={stacked ? undefined : 1}
            className={cn(
              "text-xs",
              REVIEW_TONE_CLASS[implementationReviewTone(props.subagent.review)],
            )}
          >
            {implementationReviewLabel(props.subagent.review, messages)}
          </Text>
        ) : null}
        {detail ? (
          <Text
            numberOfLines={props.details === "expanded" ? undefined : 3}
            className={cn(
              "text-xs text-foreground-muted",
              presentation.tone === "failed" && SUBAGENT_TONE_TEXT_CLASS.failed,
            )}
          >
            {detail}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

export function SubagentMetadata(props: {
  readonly environmentId: EnvironmentId;
  readonly subagent: SubagentRowSubagent;
}) {
  const { environmentId, subagent } = props;
  const messages = useMessages();
  const modelNote = delegatedTaskModelNote(subagent, messages);
  const stacked = useStackedSubagentRow();
  // A task in a linked environment runs a provider instance of that environment.
  const config = useEnvironmentServerConfig(subagent.remoteChild?.environmentId ?? environmentId);
  const providers = (config?.providers ?? []).map((candidate) => {
    const rawConfig = config?.settings.providerInstances[candidate.instanceId]?.config;
    const instanceConfig =
      rawConfig !== null && typeof rawConfig === "object"
        ? (rawConfig as Readonly<Record<string, unknown>>)
        : null;
    const agentId = instanceConfig?.source === "local" ? undefined : instanceConfig?.agentId;
    return {
      ...candidate,
      driverKind: candidate.driver,
      accentColor: normalizeProviderAccentColor(candidate.accentColor),
      acpRegistryAgentId: typeof agentId === "string" ? agentId.trim() || undefined : undefined,
    };
  });
  const provider = providers.find(
    (candidate) => candidate.instanceId === subagent.providerInstanceId,
  );
  const showBadge = provider !== undefined && shouldShowInstanceBadge(provider, providers);
  // A remote task's own driver is only a "remote" label.
  const driver =
    provider?.driver ?? (subagent.remoteChild === undefined ? subagent.driver : undefined);
  const parent = useThreadShell(scopeThreadRef(environmentId, subagent.threadId))?.source;
  const child = useThreadShell(
    subagent.childThreadId === null ? null : scopeThreadRef(environmentId, subagent.childThreadId),
  )?.source;
  const parentProject = useProject(
    parent ? scopeProjectRef(environmentId, parent.projectId) : null,
  );
  const childProject = useProject(child ? scopeProjectRef(environmentId, child.projectId) : null);
  const selection = subagent.modelSelection;
  const { modelLabel, modelSlug, workspace } = resolveSubagentMetadata(
    {
      model: subagent.model,
      modelSelection: selection,
      provider,
      parentThread: parent,
      childThread: child,
      parentProject,
      childProject,
    },
    messages,
  );
  const branchLabel = messages(msg("Branch", { $context: "field label" }));
  const effort = formatSubagentEffort({ modelSlug, modelSelection: selection, provider });
  return (
    <>
      <View className={cn("min-w-0 gap-1.5", !stacked && "flex-row items-center")}>
        <View className="min-w-0 shrink flex-row items-center gap-1.5">
          {showBadge ? (
            <ProviderInstanceIcon
              provider={provider.driver}
              iconUrl={provider.iconUrl}
              size={12}
              displayName={resolveProviderInstanceDisplayName(provider)}
              accentColor={provider.accentColor}
              showBadge
            />
          ) : driver === undefined ? (
            <SymbolView name="robot" size={11} tintColorClassName="accent-icon-muted" />
          ) : (
            <ProviderIcon provider={driver} iconUrl={provider?.iconUrl} size={12} />
          )}
          <Text
            className="min-w-0 shrink text-xs text-foreground-muted"
            numberOfLines={stacked ? undefined : 1}
          >
            {provider ? `${resolveProviderInstanceDisplayName(provider)} · ` : ""}
            {modelLabel}
            {effort ? ` · ${effort}` : ""}
          </Text>
        </View>
        {workspace.map(({ label, value }) => (
          // Preserve the label against flattening without making it a separate accessibility stop.
          <View
            key={label}
            collapsable={false}
            accessibilityLabel={`${label}: ${value}`}
            className="min-w-0 shrink flex-row items-center gap-1.5"
          >
            {!stacked && <Text className="text-xs text-foreground-muted">·</Text>}
            <SymbolView
              name={label === branchLabel ? "arrow.triangle.branch" : "folder"}
              size={11}
              tintColorClassName="accent-icon-muted"
            />
            <Text
              className="min-w-0 shrink text-xs text-foreground-muted"
              numberOfLines={stacked ? undefined : 1}
            >
              {value}
            </Text>
          </View>
        ))}
      </View>
      {modelNote && (
        <Text numberOfLines={stacked ? undefined : 3} className="text-xs text-foreground-muted">
          {modelNote}
        </Text>
      )}
    </>
  );
}
