import {
  AssignmentCheck,
  SideTurn,
  type AssignmentChat,
  type FollowUpCheck,
  type OrchestrationV2Subagent,
  type SideAccess,
  type SideExchange,
  type SideInput,
} from "@t3tools/contracts";
import { sideMessageIntent } from "@t3tools/shared/sideMessage";
import * as Schema from "effect/Schema";

export function assignmentTarget(
  task: Pick<
    OrchestrationV2Subagent,
    "id" | "threadId" | "childThreadId" | "runId" | "botAssignment" | "origin" | "remoteChild"
  >,
): AssignmentChat | undefined {
  const { threadId, childThreadId, runId, botAssignment: assignment } = task;
  if (!childThreadId || !runId || !assignment || task.origin !== "app_owned" || task.remoteChild)
    return;
  return { threadId, taskId: task.id, childThreadId, runId, assignment };
}

export function assignmentText(prompt: string) {
  return prompt.replace(/^Act as the \w+ sub-agent for this task\.\n\n/, "");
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
