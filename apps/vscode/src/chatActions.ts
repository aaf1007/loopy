import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import { withEditorContext, type EditorAttachment } from "./editorContext";
import { PROVIDER_SEND_TURN_MAX_INPUT_CHARS, MessageId, ThreadId } from "@t3tools/contracts";
import { deriveThreadTitleSeed } from "@t3tools/client-runtime/operations";
import { buildPendingUserInputAnswers } from "@t3tools/client-runtime/state/pending-user-input";
import type { ChatAccess, ChatCommand } from "./connection/chat";
import type { ReadOnlyThreadsState } from "./threads/controller";
import { draftScope, type ChatMessage, type Draft, type EditorState } from "./chatMessages";

export function currentScope({ workspace, activeThread }: ReadOnlyThreadsState) {
  const checkout = workspace.activeCheckout;
  return checkout && !workspace.requiresCheckoutChoice
    ? draftScope(checkout.checkoutKey, activeThread.threadId)
    : null;
}

export function prepareChatCommand(
  state: ReadOnlyThreadsState,
  access: ChatAccess,
  message: ChatMessage,
): ChatCommand | null {
  const { workspace, activeThread, viewVisible } = state;
  const checkout = workspace.activeCheckout;
  const timeline = activeThread.timeline;
  const { action } = message;
  if (
    !viewVisible ||
    !checkout ||
    currentScope(state) !== message.scope ||
    access.mode !== "write" ||
    workspace.freshness !== "live" ||
    activeThread.freshness !== "live" ||
    (activeThread.threadId &&
      (!timeline ||
        activeThread.kind !== "ready" ||
        timeline.threadId !== activeThread.threadId ||
        timeline.environmentId !== checkout.environmentId ||
        timeline.projectId !== checkout.projectId))
  )
    return null;
  if (action.kind === "send") {
    const { draft } = action;
    const provider = access.providers.find((p) => p.id === draft.provider);
    const mode = timeline?.controls.runtimeMode ?? "approval-required";
    if (
      !draft.text.trim() ||
      timeline?.isWorking ||
      timeline?.controls.archived ||
      timeline?.pendingRequests.some((r) => r.responseCapability !== "not_resumable") ||
      !provider ||
      !provider.models.some((m) => m.id === draft.model) ||
      (provider.modes && !provider.modes.includes(mode))
    )
      return null;
    const modelSelection = { instanceId: provider.id, model: draft.model };
    const interactionMode = timeline?.controls.interactionMode ?? "default";
    const threadId = timeline?.threadId ?? ThreadId.make(SecureRandom.uuidV4Unsafe());
    const text = draft.text.trim();
    const title = deriveThreadTitleSeed({ text, attachments: [] });
    const unchanged =
      timeline?.controls.instanceId === provider.id && timeline.controls.model === draft.model;
    return {
      type: "send",
      input: {
        threadId,
        runtimeMode: mode,
        interactionMode,
        ...(unchanged ? {} : { modelSelection }),
        message: {
          role: "user",
          messageId: MessageId.make(SecureRandom.uuidV4Unsafe()),
          text,
          attachments: [],
        },
        dispatchMode: "start",
        resendAfterSocketLoss: false,
        ...(!timeline
          ? {
              titleSeed: title,
              bootstrap: {
                createThread: {
                  title,
                  modelSelection,
                  projectId: checkout.projectId,
                  worktreePath: checkout.worktreePath,
                  branch: checkout.branch,
                  runtimeMode: mode,
                  interactionMode,
                  createdAt: DateTime.formatIso(DateTime.nowUnsafe()),
                },
              },
            }
          : {}),
      },
    };
  }
  if (!timeline || action.kind === "draft") return null;
  const { threadId } = timeline;
  if (action.kind === "stop") {
    const runId = timeline.controls.runId;
    return timeline.isWorking && runId && action.runId === runId
      ? { type: "stop", input: { threadId, runId } }
      : null;
  }
  if (action.kind !== "approve" && action.kind !== "answer") return null;
  const request = timeline.pendingRequests.find((r) => r.requestId === action.requestId);
  if (!request || request.responseCapability === "not_resumable") return null;
  const { requestId } = request;
  if (request.kind === "approval" && action.kind === "approve") {
    const option = request.options.find((o) => o.decision === action.decision);
    return option
      ? { type: "approve", input: { threadId, requestId, decision: option.decision } }
      : null;
  }
  if (request.kind === "user_input" && action.kind === "answer") {
    const answers = buildPendingUserInputAnswers(request.questions, action.answers);
    return answers ? { type: "answer", input: { threadId, requestId, answers } } : null;
  }
  return null;
}

export class ChatEditors {
  private attachments = new Map<string, EditorAttachment[]>();
  attach(scope: string, file: Omit<EditorAttachment, "id">) {
    if (this.pending.has(scope)) return "Wait for the current action to finish.";
    const files = this.attachments.get(scope) ?? [];
    const next = [...files, { ...file, id: SecureRandom.uuidV4Unsafe() }];
    if (withEditorContext("", next).length >= PROVIDER_SEND_TURN_MAX_INPUT_CHARS)
      return "The attachments are too large. Remove one or select less text.";
    this.attachments.set(scope, next);
    this.errors.delete(scope);
    return null;
  }
  private drafts = new Map<string, Draft>();
  private errors = new Map<string, string>();
  private pending = new Map<string, ChatCommand>();
  private resolved = new Set<string>();
  clear() {
    this.attachments.clear();
    this.drafts.clear();
    this.errors.clear();
    this.pending.clear();
    this.resolved.clear();
  }
  view(scope: string): EditorState {
    return {
      scope,
      draft: this.drafts.get(scope) ?? null,
      attachments: (this.attachments.get(scope) ?? []).map(({ id, label, dirty }) => ({
        id,
        label,
        dirty,
      })),
      pending: this.pending.has(scope),
      error: this.errors.get(scope) ?? null,
    };
  }
  async handle(
    state: ReadOnlyThreadsState,
    access: ChatAccess,
    message: ChatMessage,
    execute: (command: ChatCommand) => Promise<boolean>,
    publish: () => void,
  ) {
    const { scope, action } = message;
    if (currentScope(state) !== scope || this.pending.has(scope)) return;
    const files = this.attachments.get(scope) ?? [];
    if (action.kind === "remove-context") {
      this.attachments.set(
        scope,
        files.filter((f) => f.id !== action.id),
      );
      this.errors.delete(scope);
      publish();
      return;
    }
    if (action.kind === "draft" || action.kind === "send") {
      this.drafts.set(scope, action.draft);
      if (action.kind === "draft") return;
    }
    let command = prepareChatCommand(state, access, message);
    if (command?.type === "send" && action.kind === "send") {
      const ids = action.contextIds ?? [];
      if (files.length !== ids.length || files.some((f, i) => f.id !== ids[i])) {
        this.errors.set(scope, "Attachments changed. Review them before sending.");
        publish();
        return;
      }
      const text = withEditorContext(command.input.message.text, files);
      if (text.length > PROVIDER_SEND_TURN_MAX_INPUT_CHARS) {
        this.errors.set(scope, "The message is too large. Shorten it or remove an attachment.");
        publish();
        return;
      }
      command = {
        type: "send",
        input: { ...command.input, message: { ...command.input.message, text } },
      };
    }
    const key =
      command && "requestId" in command.input
        ? JSON.stringify([scope, command.input.requestId])
        : null;
    if (!command || (key && this.resolved.has(key))) {
      this.errors.set(scope, "This action is no longer available. Check the latest conversation.");
      publish();
      return;
    }
    this.pending.set(scope, command);
    this.errors.delete(scope);
    publish();
    const ok = await execute(command).catch(() => false);
    if (this.pending.get(scope) !== command) return;
    this.pending.delete(scope);
    if (ok) {
      if (key) this.resolved.add(key);
      if (command.type === "send") {
        this.drafts.delete(scope);
        this.attachments.delete(scope);
      }
    } else {
      this.errors.set(
        scope,
        command.type === "send"
          ? "Send not confirmed. Check the thread before retrying. Your draft was kept."
          : "Action not confirmed. Check the latest status in Loopy.",
      );
    }
    publish();
    return ok && command.type === "send" && command.input.bootstrap
      ? command.input.threadId
      : undefined;
  }
}
