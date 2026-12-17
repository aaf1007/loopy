import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  botProjectRequestPreview,
  botProjectThreadDetails,
  type BotProjectThreadStatus,
} from "@t3tools/client-runtime/state/turn-item-presentation";
import type {
  EnvironmentId,
  OrchestrationV2TurnItem,
  RuntimeRequestId,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { msg, useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { useNavigateToPullRequest } from "../../native/useOpenPullRequest";
import { useProject, useQuietThreadShell } from "../../state/entities";
import { environmentThreadDetails } from "../../state/threads";
import { useThreadPr } from "../../state/use-thread-pr";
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
    "threadId" | "targetThreadId" | "title"
  >;
  readonly children: ReactNode;
}) {
  const source = useQuietThreadShell(scopeThreadRef(props.environmentId, props.item.threadId));
  if (!source?.bot?.home) return props.children;
  return (
    <BotProjectThreadCard
      target={scopeThreadRef(props.environmentId, props.item.targetThreadId)}
      title={props.item.title}
    />
  );
}

function BotProjectThreadCard(props: {
  readonly target: ScopedThreadRef;
  readonly title: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const openLinkedThread = useOpenLinkedThread();
  const shell = useQuietThreadShell(props.target);
  const project = useProject(shell ? scopeProjectRef(shell.environmentId, shell.projectId) : null);
  const { status, requestId, error } = botProjectThreadDetails(shell);
  const title = shell?.title ?? props.title ?? gt("Project thread");
  return (
    <View className="my-1 flex-row items-center rounded-[20px] border border-border bg-card-alt">
      <Pressable
        accessibilityRole="link"
        accessibilityHint={gt("Open {title}", { title })}
        className="min-w-0 flex-1 gap-1 p-3 active:opacity-70"
        onPress={() => openLinkedThread(props.target)}
      >
        <Text numberOfLines={2} className="font-t3-medium text-base text-foreground">
          {title}
        </Text>
        {status === "unavailable" ? null : (
          <View className="flex-row items-center gap-2">
            <Text className="shrink text-sm text-foreground-muted">{m(STATUS[status])}</Text>
            {project ? (
              <Text numberOfLines={1} className="min-w-0 flex-1 text-sm text-foreground-muted">
                {project.title}
              </Text>
            ) : null}
          </View>
        )}
        {requestId !== null ? <ProjectRequest target={props.target} requestId={requestId} /> : null}
        {error ? (
          <Text numberOfLines={2} className="text-sm text-danger-foreground">
            {error}
          </Text>
        ) : null}
      </Pressable>
      {shell && status !== "unavailable" ? <ProjectPullRequest shell={shell} /> : null}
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
