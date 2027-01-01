import { chatMarkdownProse } from "@t3tools/shared/markdownPipeline";
import { MAX_BOT_HANDOFF_LENGTH, TurnItemId, type RunId } from "@t3tools/contracts";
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

function resultSummary(text: string | undefined) {
  if (!text || text.length > 32_768) return;
  const prose = chatMarkdownProse(text);
  if (prose.length <= 220) return prose;
  const closing = prose.slice(prose.lastIndexOf("\n") + 1);
  return closing.length <= 110
    ? concise(prose, 219 - closing.length) + "\n" + closing
    : concise(prose, 220);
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
    testReport?: BotHandoff["testReport"];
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
  const goal =
    concise(manual, MAX_BOT_HANDOFF_LENGTH) ||
    earlier?.goal ||
    concise(first?.text, 240) ||
    concise(input.title, 240);
  // Keep one line per user turn. Repeated rotations should not grow the brief
  // or drop a decision as soon as the user sends their next message.
  let recent = (earlier?.request?.split("\n") ?? [])
    .slice(-3)
    .map((line) => concise(line, 220))
    .filter(Boolean);
  for (const message of input.messages) {
    if ((!earlier && message === first) || !userRequest(message)) continue;
    const line = concise(message.text, 220).replace(/[\n\r]+/g, " ");
    if (line === goal) continue;
    recent = [...recent.filter((prior) => prior !== line).slice(-2), line];
  }
  const request = recent.join("\n");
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
  const previousFiles =
    manual === undefined && earlier?.branch === (input.branch ?? undefined)
      ? earlier?.files
      : undefined;
  const files = [...new Set([...input.files, ...(previousFiles ?? [])])]
    .filter((path) => path.trim() === path && !!path && path.length <= MAX_BOT_HANDOFF_LENGTH)
    .slice(0, 8);
  const result = !working && manual === undefined ? resultSummary(input.result) : undefined;
  const shared = concise(input.shared, 180);
  return {
    leadId,
    projectId,
    sourceRunId,
    method: manual === undefined ? "automatic" : "manual",
    goal,
    ...(manual === undefined && {
      ...(request && { request }),
      ...(shared && { shared }),
      ...(input.testReport && { testReport: input.testReport }),
      ...(result && { result }),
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
