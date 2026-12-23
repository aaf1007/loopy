import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { visibleLinkedThreads } from "@t3tools/client-runtime/state/threads";
import {
  AuthOrchestrationOperateScope,
  DelegatedTaskRating,
  type DelegatedWorkInput,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { formatCount } from "@t3tools/shared/usageFormat";
import { Link } from "@tanstack/react-router";
import { msg, useGT, useLocale, useMessages } from "gt-react";
import { useState } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { m as resolveNow } from "../../i18n/messages";
import {
  type DelegatedWorkSource,
  type DelegatedWorkTitles,
  refreshDelegatedWork,
  useDelegatedWorkTitles,
} from "../../state/delegatedWork";
import {
  useAnyEnvironmentHiding,
  useEnvironmentThreadRefs,
  useHiddenThreadKeys,
} from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import { readableFailure } from "../pullRequest/pullRequestDetail.logic";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { type DelegatedWorkItem, type TaskChecks, taskElapsedMs } from "./delegatedWork.logic";

const PAGE_SIZE = 20;

const STATUS_LABELS: Record<DelegatedWorkItem["status"], string> = {
  completed: msg("Completed", { $context: "delegated task outcome" }),
  failed: msg("Failed", { $context: "delegated task outcome" }),
  cancelled: msg("Cancelled", { $context: "delegated task outcome" }),
  interrupted: msg("Interrupted", { $context: "delegated task outcome" }),
  unfinished: msg("Unfinished", { $context: "delegated task outcome" }),
};

const CHECKS_LABELS: Record<TaskChecks, string> = {
  passing: msg("checks passing"),
  failing: msg("checks failing"),
  pending: msg("checks pending"),
  unknown: msg("checks not recorded"),
};

const RATING_LABELS: Record<DelegatedTaskRating, string> = {
  accepted: msg("Accepted", { $context: "rating of a delegated task" }),
  reworked: msg("Reworked", { $context: "rating of a delegated task" }),
  rejected: msg("Rejected", { $context: "rating of a delegated task" }),
};

interface ListProps {
  readonly items: ReadonlyArray<DelegatedWorkItem>;
  readonly sources: ReadonlyArray<DelegatedWorkSource>;
  readonly input: DelegatedWorkInput;
}

/** The thread that did the work: here, on a linked environment, or gone. */
function agentThread(item: DelegatedWorkItem) {
  if (item.remoteChild !== undefined) return item.remoteChild;
  return item.childThreadId === null
    ? null
    : { environmentId: item.environmentId, threadId: item.childThreadId };
}

export function DelegatedWorkTasks({ items, sources, input }: ListProps) {
  const gt = useGT();
  const [pages, setPages] = useState(1);
  return (
    <div className="mt-3 flex flex-col items-start gap-2 ps-6">
      <ul className="w-full divide-y divide-border rounded-lg bg-muted/40 px-3">
        {Array.from({ length: pages }, (_, page) => (
          <TaskPage
            key={page}
            items={items.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)}
            sources={sources}
            input={input}
          />
        ))}
      </ul>
      {items.length > pages * PAGE_SIZE && (
        <Button size="xs" variant="outline" onClick={() => setPages(pages + 1)}>
          {gt("Show more")}
        </Button>
      )}
    </div>
  );
}

function TaskPage({ items, sources, input }: ListProps) {
  const readable = new Set(
    sources.flatMap(({ environmentId, status }) => (status === "ready" ? [environmentId] : [])),
  );
  const threadIds = new Map<EnvironmentId, Set<ThreadId>>();
  for (const item of items) {
    const parent = { environmentId: item.environmentId, threadId: item.parentThreadId };
    for (const ref of [parent, agentThread(item)]) {
      if (ref === null || !readable.has(ref.environmentId)) continue;
      const ids = threadIds.get(ref.environmentId) ?? new Set();
      threadIds.set(ref.environmentId, ids.add(ref.threadId));
    }
  }
  const titles = useDelegatedWorkTitles(
    [...threadIds].map(([environmentId, ids]) => [environmentId, [...ids]] as const),
  );
  return items.map((item) => (
    <TaskRow
      key={`${item.environmentId}:${item.taskId}`}
      item={item}
      titles={titles}
      input={input}
    />
  ));
}

function TaskRow({
  item,
  titles,
  input,
}: {
  readonly item: DelegatedWorkItem;
  readonly titles: ReadonlyMap<EnvironmentId, DelegatedWorkTitles>;
  readonly input: DelegatedWorkInput;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { environmentId, parentThreadId, usage } = item;
  const thread = agentThread(item);
  const elapsedMs = taskElapsedMs(item);
  const hiddenKeys = useHiddenThreadKeys();
  const loadedThreads = useEnvironmentThreadRefs(environmentId);
  const hidingAnywhere = useAnyEnvironmentHiding();
  // A delegated thread follows its parent through the tag filter.
  const hidden =
    (thread !== null && hiddenKeys.has(threadKey(thread))) ||
    visibleLinkedThreads(
      [{ id: parentThreadId }],
      environmentId,
      loadedThreads,
      hiddenKeys,
      hidingAnywhere,
    ).length === 0;
  const found = thread === null ? undefined : titles.get(thread.environmentId);
  const title =
    thread === null
      ? undefined
      : (found?.titles[thread.threadId] ??
        (found?.status === "failed" ? gt("Open thread") : undefined));
  const parentTitle = titles.get(environmentId)?.titles[parentThreadId];

  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-2.5 text-xs">
      <div className="min-w-0 flex-1 basis-64 space-y-0.5">
        <p className="flex flex-wrap items-baseline gap-x-2">
          {hidden ? (
            <span className="text-muted-foreground">{gt("Hidden by your tag filter")}</span>
          ) : thread !== null && title !== undefined ? (
            <Link
              to="/$environmentId/$threadId"
              params={thread}
              className="font-medium hover:underline"
            >
              {title || gt("Untitled")}
            </Link>
          ) : (
            <span className="text-muted-foreground">
              {thread !== null && found === undefined
                ? gt("Thread on an environment you cannot open here")
                : thread === null || found?.status === "ready"
                  ? gt("Thread no longer available")
                  : gt("Loading…")}
            </span>
          )}
          {item.followUp && <span className="text-muted-foreground">{gt("Follow-up")}</span>}
        </p>
        {!hidden && parentTitle !== undefined && (
          <Link
            to="/$environmentId/$threadId"
            params={{ environmentId, threadId: parentThreadId }}
            className="block text-muted-foreground hover:underline"
          >
            {gt("From {thread}", { thread: parentTitle || gt("Untitled") })}
          </Link>
        )}
        <p className="flex flex-wrap gap-x-3 text-muted-foreground tabular-nums">
          <span className="text-foreground">{m(STATUS_LABELS[item.status])}</span>
          <time dateTime={item.startedAt}>
            {formatDateTimeTimestamp(item.startedAt, timestampFormat)}
          </time>
          {elapsedMs !== null && <span>{formatDuration(elapsedMs, m)}</span>}
          <span>
            {usage === undefined
              ? gt("tokens not recorded")
              : usage.complete
                ? gt("{tokens} tokens", {
                    tokens: formatCount(usage.inputTokens + usage.outputTokens, locale),
                  })
                : gt("at least {tokens} tokens", {
                    tokens: formatCount(usage.inputTokens + usage.outputTokens, locale),
                  })}
          </span>
          {!hidden &&
            item.pullRequests.map((pullRequest) => (
              <Tooltip key={pullRequest.url}>
                <TooltipTrigger
                  render={
                    <a
                      href={pullRequest.url}
                      target="_blank"
                      rel="noreferrer"
                      className="underline underline-offset-2 hover:text-foreground"
                    />
                  }
                >
                  {`#${pullRequest.number} ${m(CHECKS_LABELS[pullRequest.checksState ?? "unknown"])}`}
                </TooltipTrigger>
                <TooltipPopup>
                  {gt("Last read {time}", {
                    time: formatDateTimeTimestamp(pullRequest.syncedAt, timestampFormat),
                  })}
                </TooltipPopup>
              </Tooltip>
            ))}
        </p>
      </div>
      <TaskRatingControl item={item} input={input} />
    </li>
  );
}

function TaskRatingControl({
  item,
  input,
}: {
  readonly item: DelegatedWorkItem;
  readonly input: DelegatedWorkInput;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId } = item;
  const rating = item.feedback?.rating ?? null;
  const canRate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const rate = useAtomCommand(threadEnvironment.rateDelegatedTask, { reportFailure: false });
  const [saving, setSaving] = useState(false);
  if (item.status === "unfinished") return null;
  if (!canRate) {
    return rating === null ? null : (
      <span>{gt("Rated {rating}", { rating: m(RATING_LABELS[rating]) })}</span>
    );
  }
  const save = async (next: DelegatedTaskRating | null) => {
    setSaving(true);
    const result = await rate({
      environmentId,
      input: { parentThreadId: item.parentThreadId, taskId: item.taskId, rating: next },
    });
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: resolveNow(msg("Could not save the rating")),
        description: readableFailure(
          squashAtomCommandFailure(result),
          resolveNow(msg("The server refused it.")),
        ),
      });
    } else {
      await refreshDelegatedWork(new Set([environmentId]), input);
    }
    setSaving(false);
  };
  return (
    <div className="flex items-center gap-1" aria-busy={saving}>
      {rating !== null && (
        <Button size="xs" variant="ghost" disabled={saving} onClick={() => void save(null)}>
          {gt("Remove rating")}
        </Button>
      )}
      <ToggleGroup
        aria-label={gt("Your rating")}
        variant="segmented"
        disabled={saving}
        value={rating === null ? [] : [rating]}
        onValueChange={([next]) =>
          void save(DelegatedTaskRating.literals.find((literal) => literal === next) ?? null)
        }
      >
        {DelegatedTaskRating.literals.map((literal) => (
          <Toggle key={literal} value={literal}>
            {m(RATING_LABELS[literal])}
          </Toggle>
        ))}
      </ToggleGroup>
    </div>
  );
}
