import type { PendingUserInputDraftAnswer } from "@t3tools/client-runtime/state/pending-user-input";
import type { ChatAccess } from "./connection/chat";

export type Answers = Record<
  string,
  Pick<PendingUserInputDraftAnswer, "selectedOptionValues" | "customAnswer">
>;
export type Draft = { text: string; provider: string; model: string };
export type AnswerDraft = { requestId: string; answers: Answers };
export type ChatAction =
  | { kind: "draft"; draft: Draft }
  | { kind: "send"; draft: Draft; contextIds?: string[] }
  | { kind: "remove-context"; id: string }
  | { kind: "stop"; runId: string }
  | { kind: "approve"; requestId: string; decision: string }
  | ({ kind: "draft-answer" | "answer" } & AnswerDraft);
export type ChatMessage = { type: "chat"; scope: string; action: ChatAction };
export type EditorState = {
  scope: string;
  focusMessage?: boolean;
  draft: Draft | null;
  answerDraft?: AnswerDraft;
  attachments: { id: string; label: string; dirty: boolean }[];
  pending: boolean;
  error: string | null;
};
export type ChatUpdate =
  | { type: "access"; access: ChatAccess }
  | { type: "editor"; editor: EditorState | null };

export function draftScope(checkout: string, thread: string | null) {
  return JSON.stringify([checkout, thread]);
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function validAnswer(value: unknown) {
  if (!record(value)) return false;
  return Object.entries(value).every(([key, v]) =>
    key === "customAnswer"
      ? typeof v === "string"
      : key === "selectedOptionValues" && Array.isArray(v) && v.every((x) => typeof x === "string"),
  );
}
export function isChatAction(value: unknown): value is ChatAction {
  if (!record(value)) return false;
  const size = Object.keys(value).length;
  switch (value.kind) {
    case "remove-context":
      return size === 2 && typeof value.id === "string";
    case "draft":
    case "send": {
      const d = value.draft;
      return (
        (size === 2 ||
          (size === 3 &&
            value.kind === "send" &&
            Array.isArray(value.contextIds) &&
            value.contextIds.every((id) => typeof id === "string"))) &&
        record(d) &&
        Object.keys(d).length === 3 &&
        typeof d.text === "string" &&
        typeof d.provider === "string" &&
        typeof d.model === "string"
      );
    }
    case "stop":
      return size === 2 && typeof value.runId === "string";
    case "approve":
      return (
        size === 3 && typeof value.requestId === "string" && typeof value.decision === "string"
      );
    case "draft-answer":
    case "answer":
      return (
        size === 3 &&
        typeof value.requestId === "string" &&
        record(value.answers) &&
        Object.values(value.answers).every(validAnswer)
      );
    default:
      return false;
  }
}
