import type { EnvironmentIssueEntry } from "@t3tools/client-runtime/issue-list";
import {
  ISSUE_QUEUE_MAX_ISSUES,
  type IssueQueue,
  type IssueQueueNodeId,
  type IssueQueuePreviewInput,
  type IssueQueuePreviewNode,
  type IssueQueueProblem,
  type IssueQueueTask,
  type IssueQueueWait,
} from "@t3tools/contracts";
import { msg } from "gt-react";

import { m, type MessageResolver } from "~/i18n/messages";

/** A queue reads one repository through one project, so every chosen row has to share both. */
export function canJoinQueue(
  chosen: ReadonlyArray<EnvironmentIssueEntry>,
  entry: EnvironmentIssueEntry,
): boolean {
  if (entry.state.category !== "open") return false;
  const first = chosen[0];
  if (first === undefined) return true;
  return (
    chosen.length < ISSUE_QUEUE_MAX_ISSUES &&
    first.environmentId === entry.environmentId &&
    first.projectId === entry.projectId &&
    first.tracker === entry.tracker &&
    first.host.toLowerCase() === entry.host.toLowerCase() &&
    first.scope.toLowerCase() === entry.scope.toLowerCase()
  );
}

/** Prerequisites the user changed by hand, by issue key. */
export type QueueLinks = Readonly<Record<string, ReadonlyArray<IssueQueueNodeId>>>;

export function queuePreviewInput(
  chosen: ReadonlyArray<EnvironmentIssueEntry>,
  links: QueueLinks,
  baseBranch: string | null,
): IssueQueuePreviewInput | null {
  const first = chosen[0];
  if (first === undefined) return null;
  return {
    projectId: first.projectId,
    tracker: first.tracker,
    host: first.host,
    scope: first.scope,
    issues: chosen.map(({ key }) => {
      const waitsFor = links[key];
      return waitsFor === undefined ? { key } : { key, waitsFor: [...waitsFor] };
    }),
    ...(baseBranch === null ? {} : { baseBranch }),
  };
}

/** The queued issues in the order they can start: each step waits for something in the one before. */
export function queueSteps(
  nodes: ReadonlyArray<IssueQueuePreviewNode>,
): ReadonlyArray<ReadonlyArray<IssueQueuePreviewNode>> {
  const steps: IssueQueuePreviewNode[][] = [];
  let rest = nodes.filter((node) => node.queued);
  while (rest.length > 0) {
    const left = new Set(rest.map((node) => node.id));
    const ready = rest.filter((node) => !node.waitsFor.some((id) => left.has(id)));
    // What is left waits for itself, which the preview reports as a cycle.
    if (ready.length === 0) return [...steps, rest];
    steps.push(ready);
    rest = rest.filter((node) => !ready.includes(node));
  }
  return steps;
}

/** `#12` for an issue of the queue's repository, `owner/repo#12` for any other. */
export function queueIssueName(id: IssueQueueNodeId, scope: string): string {
  const prefix = `${scope.toLowerCase()}#`;
  return id.startsWith(prefix) ? id.slice(prefix.length - 1) : id;
}

export function queueWaitText(
  wait: IssueQueueWait,
  queue: Pick<IssueQueue, "scope" | "baseBranch">,
  resolve: MessageResolver = m,
): string {
  const issue = queueIssueName(wait.id, queue.scope);
  const change = `#${wait.change?.number ?? ""}`;
  switch (wait.reason) {
    case "not-started":
      return resolve(msg("{issue} has not started.", { issue }));
    case "running":
      return resolve(msg("{issue} is in progress.", { issue }));
    case "failed":
      return resolve(msg("{issue} failed.", { issue }));
    case "cancelled":
      return resolve(msg("{issue} was cancelled.", { issue }));
    case "issue-open":
      return resolve(msg("{issue} is still open.", { issue }));
    case "not-completed":
      return resolve(msg("{issue} was closed without being completed.", { issue }));
    case "no-merged-change":
      return resolve(msg("{issue} has no merged pull request.", { issue }));
    case "change-open":
      return resolve(
        msg("Pull request {change} for {issue} is not merged yet.", { change, issue }),
      );
    case "not-on-base":
      return resolve(
        msg("Pull request {change} for {issue} is merged, but its commit is not in {branch}.", {
          change,
          issue,
          branch: queue.baseBranch,
        }),
      );
    case "unverified":
      return resolve(msg("The change for {issue} is not confirmed yet.", { issue }));
  }
}

export function queueProblemText(
  problem: IssueQueueProblem,
  scope: string,
  resolve: MessageResolver = m,
): string {
  if (problem.kind === "cycle") {
    return resolve(
      msg("{issues} wait for each other. Remove one of the links between them.", {
        issues: problem.ids.map((id) => queueIssueName(id, scope)).join(", "),
      }),
    );
  }
  const issue = queueIssueName(problem.id, scope);
  switch (problem.kind) {
    case "closed":
      return resolve(msg("{issue} is already closed.", { issue }));
    case "unreadable":
      return resolve(msg("{issue} cannot be read: {detail}", { issue, detail: problem.detail }));
    case "hidden-prerequisites":
      return resolve(
        msg(
          "{count, plural, one {{issue} waits for {count} issue your account cannot see.} other {{issue} waits for {count} issues your account cannot see.}}",
          { issue, count: problem.count },
        ),
      );
    case "already-queued":
      return resolve(
        msg("{issue} is already in a queue. Cancel or remove that queue first.", { issue }),
      );
  }
}

const UNSETTLED: ReadonlySet<IssueQueueTask["status"]> = new Set([
  "waiting",
  "starting",
  "running",
]);

export const isQueueTaskUnsettled = (task: IssueQueueTask) => UNSETTLED.has(task.status);

/** Nothing left to start or stop, so the queue can leave the list. */
export const isQueueSettled = (queue: IssueQueue) => !queue.tasks.some(isQueueTaskUnsettled);

export const isQueueFull = (queue: IssueQueue) =>
  queue.tasks.filter((task) => task.status === "starting" || task.status === "running").length >=
  queue.maxRunning;
