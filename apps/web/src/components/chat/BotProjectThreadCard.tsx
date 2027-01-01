import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  activeLaunchBot,
  launchSourceBot,
} from "@t3tools/client-runtime/state/home-launch-approval";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import {
  botProjectRequestPreview,
  botProjectThreadDetails,
  type BotProjectThreadStatus,
} from "@t3tools/client-runtime/state/turn-item-presentation";
import type {
  BotSelection,
  EnvironmentId,
  OrchestrationV2TurnItem,
  RuntimeRequestId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import { T, msg, useGT, useMessages } from "gt-react";
import { FolderIcon, MessageSquareIcon } from "lucide-react";
import { BotAvatar } from "../bots/BotAvatar";

import { cn } from "~/lib/utils";
import { useOpenPrLink } from "../../lib/openPullRequestLink";
import { useProject, useQuietThreadShell } from "../../state/entities";
import { useThreadDisplayedPullRequest } from "../ThreadStatusIndicators";
import { environmentThreadDetails } from "../../state/threads";
import { useLaunchAccess } from "./useLaunchAccess";
import type { HomeReportOutcome } from "./MessagesTimeline.logic";
import { BotWorkerActions } from "./BotWorkerNavigation";
import { Button } from "../ui/button";

const STATUS: Record<
  Exclude<BotProjectThreadStatus, "unavailable">,
  { readonly label: string; readonly dotClass: string }
> = {
  starting: { label: msg("Starting", { $context: "project thread status" }), dotClass: "bg-info" },
  working: { label: msg("Working", { $context: "project thread status" }), dotClass: "bg-info" },
  needs_answer: {
    label: msg("Needs your answer", { $context: "project thread status" }),
    dotClass: "bg-warning",
  },
  needs_approval: {
    label: msg("Needs approval", { $context: "project thread status" }),
    dotClass: "bg-warning",
  },
  failed: {
    label: msg("Failed", { $context: "project thread status" }),
    dotClass: "bg-destructive",
  },
  stopped: {
    label: msg("Stopped", { $context: "project thread status" }),
    dotClass: "bg-muted-foreground/60",
  },
  done: { label: msg("Done", { $context: "project thread status" }), dotClass: "bg-success" },
  idle: {
    label: msg("Ready", { $context: "project thread status" }),
    dotClass: "bg-muted-foreground/60",
  },
};

export function CreatedThreadSummary(props: {
  readonly environmentId: EnvironmentId;
  readonly homeOutcome?: HomeReportOutcome | undefined;
  readonly item: Extract<OrchestrationV2TurnItem, { readonly type: "thread_created" }>;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const { item } = props;
  const home = useQuietThreadShell(scopeThreadRef(props.environmentId, item.threadId));
  const bot = launchSourceBot(home);
  const destination = useQuietThreadShell(
    bot ? scopeThreadRef(props.environmentId, item.targetThreadId) : null,
  );
  if (home && bot && (bot.home || home.projectId !== destination?.projectId)) {
    if (home.archivedAt != null || home.deletedAt != null) return null;
    return (
      <BotProjectThreadCard
        environmentId={props.environmentId}
        homeThreadId={item.threadId}
        destination={destination}
        threadId={item.targetThreadId}
        launchRunId={item.targetRunId}
        outcome={props.homeOutcome}
        selection={bot}
        onOpen={props.onOpen}
      />
    );
  }
  return (
    <div
      data-v2-item-type={item.type}
      className="flex min-w-0 items-center gap-3 rounded-lg border border-border/60 p-3"
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted/60">
        <MessageSquareIcon className="size-4 text-secondary-label" aria-hidden />
      </span>
      <span className="min-w-0 flex-1 truncate text-sm font-medium">
        {item.title ?? gt("Created thread")}
      </span>
      <Button
        size="xs"
        variant="outline"
        aria-label={
          item.title != null ? gt("Open {title}", { title: item.title }) : gt("Open created thread")
        }
        onClick={props.onOpen}
      >
        <T>Open chat</T>
      </Button>
    </div>
  );
}

// Subscribe to the project thread only while its card has a question or approval to show.
function PendingProjectRequest(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly requestId: RuntimeRequestId;
}) {
  const requests = useAtomValue(
    environmentThreadDetails.pendingRequestsAtom(
      scopeThreadRef(props.environmentId, props.threadId),
    ),
  );
  const text = botProjectRequestPreview(requests, props.requestId);
  return text ? (
    <p className="line-clamp-2 pb-2.5 ps-12 text-xs text-foreground/80">{text}</p>
  ) : null;
}

/** A project thread a bot launched: where it runs, how it is doing, and its pull request. */
function BotProjectThreadCard(props: {
  readonly environmentId: EnvironmentId;
  readonly homeThreadId: ThreadId;
  readonly destination: EnvironmentThreadShell | null;
  readonly launchRunId: RunId | null;
  readonly outcome: HomeReportOutcome | undefined;
  readonly threadId: ThreadId;
  readonly selection: BotSelection;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const worker = scopeThreadRef(props.environmentId, props.threadId);
  const home = scopeThreadRef(props.environmentId, props.homeThreadId);
  const { bot, directory, current, legacy, scratchWorkspaceRoot } = useLaunchAccess(
    props.environmentId,
    props.selection,
    props.homeThreadId,
  );
  const target = props.destination;
  const shell =
    current &&
    target &&
    target.deletedAt === null &&
    target.archivedAt == null &&
    !target.bot?.home &&
    !target.lineage?.sideChat
      ? target
      : null;
  const owner = useProject(
    shell === null ? null : scopeProjectRef(props.environmentId, shell.projectId),
  );
  const project = owner && !isScratchProject(owner, scratchWorkspaceRoot) ? owner : null;
  const available = project ? shell : null;
  const { status, anotherRun, requestId, error } = botProjectThreadDetails(available, props);
  const pullRequest = useThreadDisplayedPullRequest(
    props.environmentId,
    anotherRun ? null : available,
  );
  const openPrLink = useOpenPrLink(home);
  const visual = status === "unavailable" ? null : STATUS[status];
  const title = available?.title ?? gt("Project thread unavailable");
  const PullRequestIcon = pullRequest.status?.Icon;
  const assignee = available?.bot ? activeLaunchBot(directory, available.bot, available.id) : null;
  const actor = available?.bot ? assignee : bot;
  const summary = (
    <>
      {available && actor ? (
        <BotAvatar avatar={actor} size={27} />
      ) : (
        <FolderIcon aria-hidden className="mx-1 size-4.5 shrink-0 text-muted-foreground" />
      )}
      <span className="min-w-0 flex-1">
        {project ? (
          <span className="flex items-center gap-1 text-sm">
            {actor && (
              <>
                <bdi className="max-w-[48%] truncate">{actor.name}</bdi>
                {assignee ? (
                  <span aria-hidden>·</span>
                ) : (
                  <>
                    <span aria-hidden>→</span>
                    <FolderIcon
                      role="img"
                      aria-label={gt("Project folder")}
                      className="size-3.5 shrink-0 text-(--chat-sub)"
                    />
                  </>
                )}
              </>
            )}
            <bdi className="truncate">{project.title}</bdi>
          </span>
        ) : null}
        <span className="mt-0.75 flex min-w-0 items-center gap-1 text-xs text-(--chat-faint)">
          <bdi className="truncate">{title}</bdi>
          {visual && (
            <>
              <span aria-hidden>·</span>
              <span className={cn("size-1.5 shrink-0 rounded-full", visual.dotClass)} aria-hidden />
              <span className="shrink-0">{m(visual.label)}</span>
            </>
          )}
        </span>
      </span>
    </>
  );
  return (
    <div
      data-v2-item-type="thread_created"
      data-project-thread-status={status}
      className="flex w-[345px] max-w-full min-w-0 flex-col rounded-bubble rounded-bl-md bg-(--chat-tile) pe-2"
    >
      <div className="flex min-w-0 items-center gap-1 rounded-[inherit]">
        {available && !legacy ? (
          <BotWorkerActions home={home} worker={worker} onOpen={props.onOpen} summary={summary} />
        ) : (
          <div className="flex min-h-16 min-w-0 flex-1 items-center gap-2 py-2.5 ps-3.5 pe-1">
            {summary}
            {available && (
              <Button size="xs" variant="outline" onClick={props.onOpen}>
                <T>Open chat</T>
              </Button>
            )}
          </div>
        )}
        {pullRequest.url === undefined ? null : (
          <a
            href={pullRequest.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex shrink-0 items-center gap-1 text-xs text-secondary-label hover:text-foreground"
            onClick={(event) => {
              if (pullRequest.url !== undefined) openPrLink(event, pullRequest.url);
            }}
          >
            {PullRequestIcon === undefined ? null : (
              <PullRequestIcon
                className={cn("size-3.5", pullRequest.status?.colorClass)}
                aria-hidden
              />
            )}
            {pullRequest.status?.label ?? `#${pullRequest.number}`}
          </a>
        )}
      </div>
      {requestId !== null ? (
        <PendingProjectRequest
          environmentId={props.environmentId}
          threadId={props.threadId}
          requestId={requestId}
        />
      ) : null}
      {error ? <p className="line-clamp-2 pb-2.5 ps-12 text-xs text-destructive">{error}</p> : null}
    </div>
  );
}
