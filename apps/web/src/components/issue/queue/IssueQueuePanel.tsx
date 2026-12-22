import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  IssueQueue,
  IssueQueueActionInput,
  IssueQueueTask,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  CirclePlayIcon,
  CircleSlashIcon,
  ClockIcon,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { MiddleTruncate } from "~/components/ui/middle-truncate";
import { toastManager } from "~/components/ui/toast";
import { m } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import { readLocalApi } from "~/localApi";
import { issueEnvironment } from "~/state/issues";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { buildThreadRouteParams } from "~/threadRoutes";

import { readableFailure } from "../../pullRequest/pullRequestDetail.logic";
import type { IssueRowTarget } from "../IssueRow";
import {
  isQueueFull,
  isQueueSettled,
  isQueueTaskUnsettled,
  queueWaitText,
} from "./issueQueue.logic";

type OpenIssue = (issue: Omit<IssueRowTarget, "host"> & { readonly host?: string }) => void;

const STATUS_ICONS: Record<IssueQueueTask["status"], { Icon: LucideIcon; tone: string }> = {
  waiting: { Icon: ClockIcon, tone: "text-muted-foreground" },
  starting: { Icon: CirclePlayIcon, tone: "text-info" },
  running: { Icon: CirclePlayIcon, tone: "text-info" },
  finished: { Icon: CircleCheckIcon, tone: "text-success" },
  failed: { Icon: CircleAlertIcon, tone: "text-destructive" },
  cancelled: { Icon: CircleSlashIcon, tone: "text-muted-foreground" },
};

/** The queues of one environment: what each issue waits for, and the thread that works on it. */
export function IssueQueuePanel({
  environmentId,
  environmentLabel,
  onOpenIssue,
}: {
  environmentId: EnvironmentId;
  /** Names the server, where the page shows more than one. */
  environmentLabel?: string | undefined;
  onOpenIssue: OpenIssue;
}) {
  const { data, error } = useEnvironmentQuery(
    issueEnvironment.queues({ environmentId, input: {} }),
  );
  if (data === null) {
    return error === null ? null : <p className="px-3 text-xs text-destructive">{error}</p>;
  }
  return data.queues.map((queue) => (
    <QueueCard
      key={queue.id}
      environmentId={environmentId}
      environmentLabel={environmentLabel}
      queue={queue}
      onOpenIssue={onOpenIssue}
    />
  ));
}

function QueueCard({
  environmentId,
  environmentLabel,
  queue,
  onOpenIssue,
}: {
  environmentId: EnvironmentId;
  environmentLabel: string | undefined;
  queue: IssueQueue;
  onOpenIssue: OpenIssue;
}) {
  const gt = useGT();
  const canOperate = useAtomValue(issueEnvironment.actOnQueue.permissionAtom(environmentId));
  const actOnQueue = useAtomCommand(issueEnvironment.actOnQueue, { reportFailure: false });
  const [acting, setActing] = useState(false);
  const act = async (input: IssueQueueActionInput) => {
    setActing(true);
    const result = await actOnQueue({ environmentId, input });
    setActing(false);
    if (result._tag === "Success") return;
    toastManager.add({
      type: "error",
      title: m(msg("Could not change the queue")),
      description: readableFailure(
        squashAtomCommandFailure(result),
        m(msg("The server refused it.")),
      ),
    });
  };
  const cancel = async () => {
    const confirmed = await readLocalApi()?.dialogs.confirm(
      gt(
        "Cancel this queue?\nAgents that are working on its issues stop. Their threads and worktrees stay.",
      ),
    );
    if (confirmed) await act({ queueId: queue.id, action: "cancel" });
  };
  const settled = isQueueSettled(queue);
  const disabled = !canOperate || acting;
  return (
    <section
      aria-label={gt("Issue queue for {repository}", { repository: queue.scope })}
      className="flex flex-col rounded-lg border"
    >
      <header className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <h2 className="min-w-0 truncate text-sm font-medium">
          {gt("Queue: {repository} into {branch}", {
            repository: queue.scope,
            branch: queue.baseBranch,
          })}
        </h2>
        <QueueStatusBadge queue={queue} settled={settled} />
        {environmentLabel === undefined ? null : (
          <span className="truncate text-xs text-muted-foreground">{environmentLabel}</span>
        )}
        <div className="ms-auto flex items-center gap-1">
          {queue.status === "cancelled" || settled ? (
            <Button
              size="xs"
              variant="outline"
              disabled={disabled}
              onClick={() => void act({ queueId: queue.id, action: "dismiss" })}
            >
              <T>Remove from list</T>
            </Button>
          ) : (
            <>
              <Button
                size="xs"
                variant="outline"
                disabled={disabled}
                onClick={() =>
                  void act({
                    queueId: queue.id,
                    action: queue.status === "paused" ? "resume" : "pause",
                  })
                }
              >
                {queue.status === "paused" ? (
                  <T context="button, let the queue start issues again">Resume</T>
                ) : (
                  <T context="button, stop the queue starting issues">Pause</T>
                )}
              </Button>
              <Button size="xs" variant="ghost" disabled={disabled} onClick={() => void cancel()}>
                <T>Cancel queue</T>
              </Button>
            </>
          )}
        </div>
      </header>
      {queue.error === null ? null : (
        <p className="border-b px-3 py-2 text-xs text-destructive">{queue.error}</p>
      )}
      <ul className="flex flex-col divide-y">
        {queue.tasks.map((task) => (
          <QueueTaskRow
            key={task.id}
            environmentId={environmentId}
            queue={queue}
            task={task}
            disabled={disabled}
            onAct={(action) =>
              void act({ queueId: queue.id, action, taskId: task.id, attempt: task.attempt })
            }
            onOpenIssue={onOpenIssue}
          />
        ))}
      </ul>
    </section>
  );
}

function QueueStatusBadge({ queue, settled }: { queue: IssueQueue; settled: boolean }) {
  if (queue.status === "cancelled") {
    return (
      <Badge variant="secondary">
        <T context="issue queue state">Cancelled</T>
      </Badge>
    );
  }
  if (settled) {
    return queue.tasks.some((task) => task.status === "failed") ? (
      <Badge variant="error">
        <T context="issue queue state, some issues failed">Needs attention</T>
      </Badge>
    ) : (
      <Badge variant="success">
        <T context="issue queue state, every issue was worked on">Done</T>
      </Badge>
    );
  }
  return queue.status === "paused" ? (
    <Badge variant="warning">
      <T context="issue queue state">Paused</T>
    </Badge>
  ) : (
    <Badge variant="info">
      <T context="issue queue state">Active</T>
    </Badge>
  );
}

function QueueTaskRow({
  environmentId,
  queue,
  task,
  disabled,
  onAct,
  onOpenIssue,
}: {
  environmentId: EnvironmentId;
  queue: IssueQueue;
  task: IssueQueueTask;
  disabled: boolean;
  onAct: (action: "cancel-task" | "retry-task") => void;
  onOpenIssue: OpenIssue;
}) {
  const gt = useGT();
  const { Icon, tone } = STATUS_ICONS[task.status];
  const retryable =
    queue.status !== "cancelled" && (task.status === "failed" || task.status === "cancelled");
  return (
    <li className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2">
      <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", tone)} />
      <div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
        <button
          type="button"
          className="flex min-w-0 items-center gap-2 text-start text-sm hover:underline"
          onClick={() =>
            onOpenIssue({
              environmentId,
              projectId: queue.projectId,
              tracker: queue.tracker,
              ...(queue.host === undefined ? {} : { host: queue.host }),
              scope: queue.scope,
              key: task.key,
              url: task.url,
            })
          }
        >
          <span className="shrink-0 tabular-nums text-muted-foreground">{task.displayKey}</span>
          <span className="truncate">{task.title}</span>
        </button>
        <QueueTaskState queue={queue} task={task} />
        {task.branch === null ? null : (
          <p className="text-xs text-muted-foreground">
            {gt("Branch {branch} from {commit}", {
              branch: task.branch,
              commit: task.baseCommit?.slice(0, 8) ?? "",
            })}
          </p>
        )}
        {task.worktreePath === null ? null : (
          <div className="font-mono text-xs text-muted-foreground">
            <MiddleTruncate value={task.worktreePath} />
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {task.threadId === null ? null : (
          <Button
            size="xs"
            variant="outline"
            render={
              <Link
                to="/$environmentId/$threadId"
                params={buildThreadRouteParams({ environmentId, threadId: task.threadId })}
              />
            }
          >
            <T>Open thread</T>
          </Button>
        )}
        {retryable ? (
          <Button
            size="xs"
            variant="outline"
            disabled={disabled}
            aria-label={gt("Try {issue} again", { issue: task.displayKey })}
            onClick={() => onAct("retry-task")}
          >
            <T>Retry</T>
          </Button>
        ) : null}
        {isQueueTaskUnsettled(task) ? (
          <Button
            size="xs"
            variant="ghost"
            disabled={disabled}
            aria-label={gt("Cancel {issue}", { issue: task.displayKey })}
            onClick={() => onAct("cancel-task")}
          >
            <T context="button, stop this issue's task">Cancel</T>
          </Button>
        ) : null}
      </div>
    </li>
  );
}

function QueueTaskState({ queue, task }: { queue: IssueQueue; task: IssueQueueTask }) {
  const gt = useGT();
  const resolve = useMessages();
  const lines = (() => {
    switch (task.status) {
      case "waiting":
        if (task.waits.length > 0) {
          return task.waits.map((wait) => queueWaitText(wait, queue, resolve));
        }
        if (queue.status === "paused") return [gt("Ready. Starts when you resume the queue.")];
        return [
          isQueueFull(queue)
            ? gt("Ready. Starts when another issue in the queue finishes.")
            : gt("Ready to start"),
        ];
      case "starting":
        return [gt("Starting…")];
      case "running":
        return [gt("In progress", { $context: "an agent is working on this issue" })];
      case "finished":
        return [
          gt("The agent finished. Issues that wait for this one start after its change is merged."),
        ];
      case "failed":
        return [task.error ?? gt("The task failed.")];
      case "cancelled":
        return [task.error ?? gt("Cancelled", { $context: "this issue's task" })];
    }
  })();
  return (
    <div
      className={cn(
        "text-xs",
        task.status === "failed" ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </div>
  );
}
