import { TurnItemId, type RunId } from "@t3tools/contracts";
import type {
  BotHandoff,
  OrchestrationV2ConversationMessage,
  OrchestrationV2Subagent,
} from "@t3tools/contracts";

export const handoffItemId = (runId: RunId) => TurnItemId.make(`bot-handoff:${runId}`);

type Message = Pick<
  OrchestrationV2ConversationMessage,
  | "createdBy"
  | "role"
  | "text"
  | "senderThreadId"
  | "linkedSender"
  | "scheduledTaskId"
  | "idleCompaction"
  | "workflowScript"
  | "delegatedCompletion"
  | "notification"
>;
type Assignment = Pick<
  OrchestrationV2Subagent,
  "id" | "title" | "status" | "botAssignment" | "origin" | "remoteChild"
>;

function concise(text: string | undefined, limit: number) {
  const value = text?.trim() ?? "";
  if (value.length <= limit) return value;
  return (
    value
      .slice(0, limit - 1)
      .replace(/[\uD800-\uDBFF]$/, "")
      .trimEnd() + "…"
  );
}

export function userRequest(message: Message) {
  return (
    message.role === "user" &&
    message.createdBy === "user" &&
    !message.senderThreadId &&
    !message.linkedSender &&
    !message.scheduledTaskId &&
    !message.idleCompaction &&
    !message.workflowScript &&
    !message.delegatedCompletion &&
    !message.notification &&
    !!message.text.trim()
  );
}

export function sessionBrief(
  input: Pick<BotHandoff, "leadId" | "projectId" | "sourceRunId"> & {
    title: string;
    branch: string | null;
    messages: readonly Message[];
    previous?: BotHandoff | undefined;
    shared?: string | undefined;
    result?: string | undefined;
    files: readonly string[];
    checkpoint?: string | undefined;
    tasks: readonly Assignment[];
    manual?: string | undefined;
  },
): BotHandoff {
  const { leadId, projectId, sourceRunId, manual, previous } = input;
  const earlier =
    previous?.leadId === leadId && previous.projectId === projectId ? previous : undefined;
  const first = input.messages.find(userRequest);
  const last = input.messages.findLast(userRequest);
  const goal =
    concise(manual, 920) || earlier?.goal || concise(first?.text, 240) || concise(input.title, 240);
  const request = concise(last?.text ?? earlier?.request, 220);
  const jobs = input.tasks.flatMap((task): BotHandoff["jobs"] => {
    const assignment = task.botAssignment;
    if (
      task.origin !== "app_owned" ||
      task.remoteChild ||
      assignment?.lead.id !== leadId ||
      assignment.projectId !== projectId
    )
      return [];
    const member = assignment.member;
    return [
      {
        id: task.id,
        ...(member && { name: member.name }),
        title: concise(task.title ?? undefined, 80) || member?.role || "Subagent",
        revision: assignment.sourceRevision,
        state:
          task.status === "completed"
            ? "finished"
            : task.status === "running" || task.status === "pending" || task.status === "waiting"
              ? "working"
              : "stopped",
      },
    ];
  });
  const working = jobs.some((job) => job.state === "working");
  const files = [...new Set(input.files)]
    .filter((path) => path.trim() === path && !!path && path.length <= 920)
    .slice(0, 8);
  const result = concise(input.result, 220);
  const shared = concise(input.shared, 180);
  return {
    leadId,
    projectId,
    sourceRunId,
    method: manual === undefined ? "automatic" : "manual",
    goal,
    ...(manual === undefined && {
      ...(request && request !== goal && (earlier || last !== first) && { request }),
      ...(shared && { shared }),
      ...(!working && result && { result }),
    }),
    ...(input.branch && { branch: concise(input.branch, 240) }),
    ...(input.checkpoint && { checkpoint: concise(input.checkpoint, 240) }),
    next: jobs.some((job) => job.state === "stopped")
      ? "paused"
      : working
        ? "check"
        : files.length
          ? "review"
          : "wait",
    files,
    jobs:
      jobs.length <= 8
        ? jobs
        : jobs
            .toSorted((a, b) => Number(a.state === "finished") - Number(b.state === "finished"))
            .slice(0, 8),
  };
}
