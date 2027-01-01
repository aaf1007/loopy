import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { launchSourceBot } from "@t3tools/client-runtime/state/home-launch-approval";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  botProjectRequestPreview,
  botProjectThreadDetails,
  type BotProjectThreadStatus,
  type HomeReportOutcome,
} from "@t3tools/client-runtime/state/turn-item-presentation";
import type {
  BotSelection,
  ProjectId,
  EnvironmentId,
  RunId,
  ThreadId,
  OrchestrationV2TurnItem,
  RuntimeRequestId,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { msg, useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import { useNavigateToPullRequest } from "../../native/useOpenPullRequest";
import { useProject, useQuietThreadShell } from "../../state/entities";
import { environmentThreadDetails } from "../../state/threads";
import { useThreadPr } from "../../state/use-thread-pr";
import { useMobileBotAccess } from "../bots/useMobileBotAccess";
import { useOpenLinkedThread } from "./useOpenLinkedThread";

const STATUS: Record<Exclude<BotProjectThreadStatus, "unavailable">, string> = {
  starting: msg("Starting", { $context: "project thread status" }),
  working: msg("Working", { $context: "project thread status" }),
  needs_answer: msg("Needs your answer", { $context: "project thread status" }),
  needs_approval: msg("Needs approval", { $context: "project thread status" }),
  failed: msg("Failed", { $context: "project thread status" }),
  stopped: msg("Stopped", { $context: "project thread status" }),
  done: msg("Done", { $context: "project thread status" }),
  idle: msg("Ready", { $context: "project thread status" }),
};

export function CreatedThreadSummary(props: {
  readonly environmentId: EnvironmentId;
  readonly item: Pick<
    Extract<OrchestrationV2TurnItem, { readonly type: "thread_created" }>,
    "threadId" | "targetThreadId" | "title" | "targetRunId"
  >;
  readonly children: ReactNode;
  readonly outcome?: HomeReportOutcome | undefined;
}) {
  const source = useQuietThreadShell(scopeThreadRef(props.environmentId, props.item.threadId));
  const selection = launchSourceBot(source);
  const target = scopeThreadRef(props.environmentId, props.item.targetThreadId);
  const destination = useQuietThreadShell(target);
  if (!source || !selection || (!selection.home && source.projectId === destination?.projectId))
    return props.children;
  return (
    <BotProjectThreadCard
      target={target}
      destination={destination}
      sourceProjectId={source.projectId}
      selection={selection}
      homeThreadId={props.item.threadId}
      launchRunId={props.item.targetRunId}
      outcome={props.outcome}
    />
  );
}

function BotProjectThreadCard(props: {
  readonly target: ScopedThreadRef;
  readonly sourceProjectId: ProjectId;
  readonly destination: EnvironmentThreadShell | null;
  readonly selection: BotSelection;
  readonly homeThreadId: ThreadId;
  readonly launchRunId: RunId | null;
  readonly outcome: HomeReportOutcome | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const openLinkedThread = useOpenLinkedThread();
  const access = useMobileBotAccess(
    props.target.environmentId,
    props.selection,
    props.homeThreadId,
    props.sourceProjectId,
  );
  const target = props.destination;
  const shell =
    access.current &&
    target &&
    target.deletedAt === null &&
    target.archivedAt == null &&
    !target.bot?.home &&
    !target.lineage?.sideChat
      ? target
      : null;
  const project = useProject(shell ? scopeProjectRef(shell.environmentId, shell.projectId) : null);
  if (
    !shell ||
    !project ||
    project.archivedAt != null ||
    isScratchProject(project, access.scratchWorkspaceRoot)
  ) {
    return (
      <Text className="py-2 text-sm text-foreground-muted">{gt("Project thread unavailable")}</Text>
    );
  }
  const { status, anotherRun, requestId, error } = botProjectThreadDetails(shell, props);
  const title = shell.title;
  const open = () => openLinkedThread(props.target);
  const waiting = status === "needs_answer" || status === "needs_approval";
  return (
    <View className="my-1 w-full max-w-[390px] gap-2 self-start rounded-[20px] bg-grouped-card p-3.5">
      <Pressable
        accessibilityRole="link"
        accessibilityHint={gt("Open {title}", { title })}
        className="min-w-0 gap-1 active:opacity-70"
        onPress={open}
      >
        <Text numberOfLines={2} className="font-t3-medium text-base text-foreground">
          {title}
        </Text>
        {status === "unavailable" ? null : (
          <View className="flex-row items-center gap-2">
            <Text
              accessibilityLiveRegion="polite"
              className={cn(
                "shrink text-sm font-t3-medium text-foreground-muted",
                status === "done" && "text-adaptive-emerald-600-400",
                (waiting || status === "failed") && "text-warning-foreground",
              )}
            >
              {m(STATUS[status])}
            </Text>
            <Text numberOfLines={1} className="min-w-0 flex-1 text-sm text-foreground-muted">
              {project.title}
            </Text>
          </View>
        )}
        {requestId !== null ? <ProjectRequest target={props.target} requestId={requestId} /> : null}
        {error ? (
          <Text numberOfLines={2} className="text-sm text-danger-foreground">
            {error}
          </Text>
        ) : null}
      </Pressable>
      <View className="flex-row flex-wrap items-center gap-2">
        <Button
          label={gt("Open in Code")}
          accessibilityHint={gt("Open {title}", { title })}
          tone="contrast"
          size="inline"
          onPress={open}
        />
        {!anotherRun ? <ProjectPullRequest shell={shell} /> : null}
      </View>
    </View>
  );
}

function ProjectRequest(props: {
  readonly target: ScopedThreadRef;
  readonly requestId: RuntimeRequestId;
}) {
  const requests = useAtomValue(environmentThreadDetails.pendingRequestsAtom(props.target));
  const text = botProjectRequestPreview(requests, props.requestId);
  return text ? (
    <Text numberOfLines={2} className="text-sm text-foreground">
      {text}
    </Text>
  ) : null;
}

function ProjectPullRequest({ shell }: { readonly shell: EnvironmentThreadShell }) {
  const pr = useThreadPr(shell);
  const navigate = useNavigateToPullRequest();
  if (!pr) return null;
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={pr.accessibilityLabel}
      className="min-h-11 min-w-11 items-center justify-center px-3 active:opacity-70"
      onPress={() =>
        void navigate(pr.url, { environmentId: shell.environmentId, projectId: shell.projectId })
      }
    >
      <Text className={pr.textClassName}>{`#${pr.number}`}</Text>
    </Pressable>
  );
}
