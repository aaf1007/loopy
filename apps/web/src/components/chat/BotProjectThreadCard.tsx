import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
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
import { MessageSquareIcon } from "lucide-react";

import { cn } from "~/lib/utils";
import { useOpenPrLink } from "../../lib/openPullRequestLink";
import { useProject, useQuietThreadShell } from "../../state/entities";
import { useThreadDisplayedPullRequest } from "../ThreadStatusIndicators";
import { environmentThreadDetails } from "../../state/threads";
import { useEnvironment } from "../../state/environments";
import { useHomeBot } from "../bots/useBots";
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
  if (home?.bot?.home === true) {
    if (home.archivedAt != null || home.deletedAt != null) return null;
    return (
      <BotProjectThreadCard
        environmentId={props.environmentId}
        homeThreadId={item.threadId}
        threadId={item.targetThreadId}
        launchRunId={item.targetRunId}
        outcome={props.homeOutcome}
        selection={home.bot}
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
  return text ? <p className="line-clamp-2 pl-12 text-xs text-foreground/80">{text}</p> : null;
}

/** A project thread a bot's Home launched: where it runs, how it is doing, and its pull request. */
function BotProjectThreadCard(props: {
  readonly environmentId: EnvironmentId;
  readonly homeThreadId: ThreadId;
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
  const host = useEnvironment(props.environmentId);
  const legacy =
    host?.entry.enabled === true &&
    host.connection.phase === "connected" &&
    host.serverConfig != null &&
    host.serverConfig.environment.capabilities.bots !== true;
  const bot = useHomeBot(props.environmentId, props.selection);
  const target = useQuietThreadShell(worker);
  const shell =
    (legacy || bot?.homeThreadId === props.homeThreadId) &&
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
  const project =
    owner && !isScratchProject(owner, host?.serverConfig?.scratchWorkspaceRoot) ? owner : null;
  const available = project ? shell : null;
  // The shell follows the newest turn. A later request, error or PR belongs to that turn.
  const latest = available?.source.latestRunId;
  const anotherRun = !!props.launchRunId && !!latest && latest !== props.launchRunId;
  const pullRequest = useThreadDisplayedPullRequest(
    props.environmentId,
    anotherRun ? null : available,
  );
  const openPrLink = useOpenPrLink(home);
  const details = botProjectThreadDetails(available);
  const status =
    available && props.outcome
      ? props.outcome === "completed"
        ? "done"
        : "failed"
      : anotherRun
        ? "idle"
        : details.status;
  const requestId = anotherRun || props.outcome ? null : details.requestId;
  const error = !anotherRun && status === "failed" ? details.error : null;
  const visual = status === "unavailable" ? null : STATUS[status];
  const title = available?.title ?? gt("Project thread unavailable");
  const PullRequestIcon = pullRequest.status?.Icon;
  return (
    <div
      data-v2-item-type="thread_created"
      data-project-thread-status={status}
      className="flex w-full min-w-0 max-w-[24.375rem] flex-col gap-2 rounded-bubble bg-(--conversation-bubble) p-3 sm:px-4.25 sm:py-4"
    >
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted/60">
          <MessageSquareIcon className="size-4 text-secondary-label" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{title}</div>
          {visual !== null || project !== null ? (
            <div className="flex min-w-0 items-center gap-1.5 text-xs text-foreground/80">
              {visual === null ? null : (
                <>
                  <span className={cn("size-1.5 shrink-0 rounded-full", visual.dotClass)} />
                  <span className="shrink-0">{m(visual.label)}</span>
                </>
              )}
              {visual !== null && project !== null ? <span aria-hidden>·</span> : null}
              {project === null ? null : <span className="truncate">{project.title}</span>}
            </div>
          ) : null}
        </div>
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
      {available ? (
        legacy ? (
          <Button size="xs" variant="outline" onClick={props.onOpen}>
            <T>Open chat</T>
          </Button>
        ) : (
          <BotWorkerActions home={home} worker={worker} onOpen={props.onOpen} />
        )
      ) : null}
      {requestId !== null ? (
        <PendingProjectRequest
          environmentId={props.environmentId}
          threadId={props.threadId}
          requestId={requestId}
        />
      ) : null}
      {error ? <p className="line-clamp-2 pl-12 text-xs text-destructive">{error}</p> : null}
    </div>
  );
}
