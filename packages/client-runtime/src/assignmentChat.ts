import {
  AssignmentCheck,
  SideTurn,
  type AssignmentChat,
  type FollowUpCheck,
  type OrchestrationV2Subagent,
  type SideAccess,
  type SideExchange,
  type SideInput,
  type SideSnapshot,
} from "@t3tools/contracts";
import { sideMessageIntent } from "@t3tools/shared/sideMessage";
import * as Schema from "effect/Schema";
import { msg, mFallback } from "gt-i18n";
import type { MFunctionType } from "gt-i18n/types";
import type { EnvironmentThreadShell } from "./state/models.ts";
import { subagentCardDetail, subagentDetailPreview } from "./state/subagentDisplay.ts";

type AssignmentTask = Pick<
  OrchestrationV2Subagent,
  "id" | "threadId" | "childThreadId" | "runId" | "botAssignment" | "origin" | "remoteChild"
>;

export function assignmentTarget(task: AssignmentTask): AssignmentChat | undefined {
  const { threadId, childThreadId, runId, botAssignment: assignment } = task;
  if (!childThreadId || !runId || !assignment || task.origin !== "app_owned" || task.remoteChild)
    return;
  return { threadId, taskId: task.id, childThreadId, runId, assignment };
}

export function assignmentInChat(
  task: AssignmentTask,
  parent:
    | Pick<EnvironmentThreadShell, "id" | "projectId" | "bot" | "botAssignment">
    | null
    | undefined,
) {
  if (!parent?.bot || parent.bot.leadId || parent.botAssignment) return;
  const target = assignmentTarget(task);
  if (
    target &&
    target.threadId === parent.id &&
    target.assignment.projectId === parent.projectId &&
    target.assignment.lead.id === parent.bot.id
  )
    return target;
}

export function assignmentText(prompt: string) {
  return prompt.replace(/^Act as the \w+ sub-agent for this task\.\n\n/, "");
}

export function assignmentResult(
  {
    status,
    result,
    botResultBlocked,
  }: Pick<OrchestrationV2Subagent, "status" | "result" | "botResultBlocked">,
  feed: SideSnapshot | null | undefined,
) {
  if (
    !feed ||
    feed.access.mode === "archived" ||
    botResultBlocked ||
    status !== "completed" ||
    !result
  )
    return null;
  if (
    feed.messages.some(
      ({ reply }) => reply && "text" in reply && reply.text.trim() === result.trim(),
    )
  )
    return null;
  return subagentCardDetail(subagentDetailPreview({ status, result }));
}

export const SideDraft = Schema.NullOr(
  Schema.Struct({
    id: Schema.String.check(Schema.isUUID()),
    text: Schema.String.check(Schema.isMaxLength(1600)),
    turn: Schema.NullOr(SideTurn),
    check: Schema.optionalKey(AssignmentCheck),
  }),
);
export type SideDraft = typeof SideDraft.Type;

function claimed({ reply }: SideExchange) {
  return !reply || reply.type === "sent" || reply.type === "interrupted";
}

export function sideComposer({
  access,
  messages = [],
  draft,
  paused,
  canCheck,
}: {
  access: SideAccess | undefined;
  messages?: readonly SideExchange[];
  draft: SideDraft;
  paused?: boolean;
  canCheck: boolean;
}) {
  const sent = draft && messages.some((message) => message.id === draft.id);
  const turn = paused ? null : (access?.turn ?? null);
  const check = canCheck && !paused && !turn ? access?.check : undefined;
  const offerCheck =
    !!turn &&
    !messages.some(
      (message) =>
        message.turn?.runId === turn.runId &&
        message.turn.providerTurnId === turn.providerTurnId &&
        claimed(message),
    );
  const offerFollowUp =
    !!check &&
    !messages.some((message) => message.check?.runId === check.runId && claimed(message));
  // A draft started during a live turn must never launch a follow-up when that turn finishes.
  const pin = draft && !sent ? draft : { turn, ...(check && { check }) };
  return {
    turn,
    check,
    offerCheck,
    offerFollowUp,
    text: sent ? "" : (draft?.text ?? ""),
    placeholder(name: string, completed: boolean, resolve: MFunctionType = mFallback) {
      if (!access || access.mode === "archived") return "";
      if (turn) return resolve(msg("Message {name}…", { name }));
      if (access.mode === "progress") return resolve(msg("Ask for recorded progress…"));
      return completed || check
        ? resolve(msg("Ask about the result…"))
        : resolve(msg("Ask about this task…"));
    },
    edit: (text: string, id: string): SideDraft => (text ? { ...pin, text, id } : null),
  };
}

export function sideRequest(
  target: AssignmentChat,
  draft: NonNullable<SideDraft>,
  canCheck: boolean,
):
  | { kind: "check"; input: FollowUpCheck }
  | { kind: "post"; input: { target: AssignmentChat; input: SideInput } } {
  const { id, check, turn } = draft;
  const text = draft.text.trim();
  const action = sideMessageIntent(text, target.assignment.member?.name);
  if (action === "guide" && check && canCheck)
    return { kind: "check", input: { target, id, text, check } };
  const input: SideInput = { id, text, action, ...(action === "guide" && turn ? { turn } : {}) };
  return { kind: "post", input: { target, input } };
}

export function sideReplyText(reply: SideExchange["reply"]) {
  if (!reply || !("text" in reply)) return null;
  return reply.type === "progress"
    ? reply.text.replace(/\r?\n(?:[ \t]*\r?\n){2,}/gu, "\n\n")
    : reply.text;
}

export function sideExchangeStatus(
  { reply, check, action }: SideExchange,
  resolve: MFunctionType = mFallback,
) {
  if (!reply) return resolve(msg("Pending"));
  switch (reply.type) {
    case "sent":
      return check
        ? resolve(msg("Follow-up started in a separate working copy."))
        : resolve(msg("Check sent to this assignment."));
    case "unavailable":
      if (reply.reason === "checkout")
        return resolve(
          msg("I couldn’t verify this working copy. Check the branch before trying again."),
        );
      return action === "guide"
        ? resolve(msg("No work changed. Share this request with the lead to review it."))
        : resolve(msg("No progress to show yet."));
    case "review":
      return resolve(msg("No work changed. Share this request with the lead to review it."));
    case "interrupted":
      return resolve(msg("Delivery unconfirmed. Check the assignment before trying again."));
    case "failed":
      return resolve(msg("Could not send message."));
    case "progress":
      return resolve(msg("Recorded progress"));
    case "answer":
      return null;
  }
}

export function assignmentFollowUp<A extends AssignmentTask>(
  target: AssignmentChat,
  message: SideExchange,
  agents: readonly A[],
) {
  const taskId = message.reply?.type === "sent" && message.check && message.reply.taskId;
  if (!taskId || taskId === target.taskId) return;
  const task = agents.find((agent) => agent.id === taskId);
  const next = task && assignmentTarget(task);
  if (
    next &&
    next.threadId === target.threadId &&
    next.assignment.lead.id === target.assignment.lead.id &&
    next.assignment.member?.id === target.assignment.member?.id &&
    next.assignment.projectId === target.assignment.projectId
  )
    return task;
}
