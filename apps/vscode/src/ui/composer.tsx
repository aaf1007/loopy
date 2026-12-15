import { Paperclip, FileText, ArrowUp, Plus, Square, X } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import {
  buildPendingUserInputAnswers,
  togglePendingUserInputOptionSelection,
  setPendingUserInputCustomAnswer,
  isPendingUserInputOptionSelected,
} from "@t3tools/client-runtime/state/pending-user-input";
import type { Answers, ChatAction, Draft, EditorState } from "../chatMessages";
import type { ChatAccess } from "../connection/chat";
import type { ReadOnlyPendingRequest, ReadOnlyTimelineSnapshot } from "../threads/timeline";

type Respond = (action: ChatAction) => void;

function Request({
  request,
  respond,
  disabled,
}: {
  request: ReadOnlyPendingRequest;
  respond: Respond;
  disabled: boolean;
}) {
  const [answers, setAnswers] = useState<Answers>(() =>
    request.kind === "user_input"
      ? Object.fromEntries(
          request.questions.map((q) => [q.id, { customAnswer: q.initialAnswer ?? "" }]),
        )
      : {},
  );
  if (request.kind === "approval") {
    return (
      <section className="request">
        <strong>{request.title}</strong>
        {request.detail && <pre>{request.detail}</pre>}
        {request.reason && <p>{request.reason}</p>}
        {request.options.map((option) => (
          <div key={option.decision}>
            {option.warning && <p>{option.warning}</p>}
            <button
              className={option.decision === "accept" ? "primary" : "secondary"}
              disabled={disabled}
              onClick={() =>
                respond({
                  kind: "approve",
                  requestId: request.requestId,
                  decision: option.decision,
                })
              }
            >
              {option.label}
            </button>
          </div>
        ))}
      </section>
    );
  }
  return (
    <section className="request">
      {request.questions.map((q) => {
        const answer = answers[q.id];
        return (
          <fieldset disabled={disabled} key={q.id}>
            <legend>{q.header}</legend>
            <p>{q.question}</p>
            {q.options.map((option) => {
              const value = option.value ?? option.label;
              return (
                <label key={value}>
                  <input
                    type={q.multiSelect ? "checkbox" : "radio"}
                    name={q.id}
                    checked={isPendingUserInputOptionSelected(q, answer, value)}
                    onChange={() =>
                      setAnswers({
                        ...answers,
                        [q.id]: togglePendingUserInputOptionSelection(q, answer, value),
                      })
                    }
                  />
                  <span>
                    {option.label}
                    {option.description && option.description !== option.label && (
                      <small>{option.description}</small>
                    )}
                    {option.preview && <pre>{option.preview}</pre>}
                  </span>
                </label>
              );
            })}
            {q.allowCustomAnswer !== false && (
              <textarea
                rows={2}
                aria-label={q.question}
                placeholder="Your answer"
                value={answer?.customAnswer ?? ""}
                onChange={(e) =>
                  setAnswers({
                    ...answers,
                    [q.id]: setPendingUserInputCustomAnswer(q, answer, e.target.value),
                  })
                }
              />
            )}
          </fieldset>
        );
      })}
      <button
        className="primary"
        disabled={disabled || !buildPendingUserInputAnswers(request.questions, answers)}
        onClick={() => respond({ kind: "answer", requestId: request.requestId, answers })}
      >
        Submit answers
      </button>
    </section>
  );
}

export function Composer({
  access,
  editor,
  timeline,
  live,
  attach,
  request,
  respond,
}: {
  access: ChatAccess;
  editor: EditorState;
  timeline: ReadOnlyTimelineSnapshot | null;
  live: boolean;
  attach: () => void;
  request: ReadOnlyPendingRequest | undefined;
  respond: Respond;
}) {
  const [expanded, expand] = useState(Boolean(editor.draft));
  const [local, setLocal] = useState<Draft | null>(editor.draft);
  const message = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const input = message.current;
    if (!editor.focusMessage || !input) return;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }, [editor]);
  const controls = timeline?.controls;
  const draft = local ?? {
    text: "",
    provider: controls?.instanceId ?? "",
    model: controls?.model ?? "",
  };
  const mode = controls?.runtimeMode ?? "approval-required";
  const providers = access.providers.filter((p) => !p.modes || p.modes.includes(mode));
  const provider = providers.find((p) => p.id === draft.provider);
  const model = provider?.models.find((m) => m.id === draft.model);
  const disabled = !live || editor.pending;
  const canSend = !disabled && !!model && !!draft.text.trim() && !timeline?.isWorking && !request;
  function update(changes: Partial<Draft>) {
    const next = { ...draft, ...changes };
    setLocal(next);
    respond({ kind: "draft", draft: next });
  }
  function submit() {
    if (canSend) respond({ kind: "send", draft, contextIds: editor.attachments.map((f) => f.id) });
  }
  if (controls?.archived) return <aside>Reopen this thread in Loopy to send messages.</aside>;
  if (!timeline && !expanded && !editor.attachments.length)
    return (
      <button
        className="new-thread primary"
        aria-label="Create new thread"
        onClick={() => expand(true)}
      >
        <Plus size={15} /> New thread
      </button>
    );
  const runId = controls?.runId;
  const stop =
    runId && timeline?.isWorking ? (
      <button
        className="stop"
        disabled={disabled}
        aria-label="Stop turn"
        onClick={() => respond({ kind: "stop", runId })}
      >
        <Square size={12} fill="currentColor" />
        Stop
      </button>
    ) : null;
  return (
    <div className="composer">
      {editor.error && <div role="alert">{editor.error}</div>}
      {request ? (
        <>
          <Request
            key={request.requestId}
            request={request}
            respond={respond}
            disabled={disabled}
          />
          {stop}
        </>
      ) : (
        <>
          {!timeline && (
            <div className="compose-head">
              <strong>New thread</strong>
              {!editor.attachments.length && (
                <button aria-label="Close composer" onClick={() => expand(false)}>
                  <X size={14} />
                </button>
              )}
            </div>
          )}
          <div className="compose-input">
            {editor.attachments.map((file) => (
              <div key={file.id} className="editor-file">
                <FileText size={14} />
                <span>{file.label}</span>
                {file.dirty && <small>Unsaved</small>}
                <button
                  disabled={editor.pending}
                  aria-label={"Remove " + file.label}
                  onClick={() => respond({ kind: "remove-context", id: file.id })}
                >
                  <X size={13} />
                </button>
              </div>
            ))}
            <textarea
              ref={message}
              rows={3}
              placeholder={timeline ? "Message this thread" : "What should the agent do?"}
              aria-label="Message"
              value={draft.text}
              disabled={editor.pending}
              onChange={(e) => update({ text: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  submit();
                }
              }}
            />
            <div className="compose-actions">
              <button
                className="attach"
                disabled={disabled}
                onClick={attach}
                aria-label="Attach active file"
              >
                <Paperclip size={15} />
              </button>
              <select
                aria-label="Provider"
                disabled={disabled || timeline?.isWorking}
                value={provider?.id ?? ""}
                onChange={(e) => {
                  const p = providers.find((p) => p.id === e.target.value);
                  if (p)
                    update({
                      provider: p.id,
                      model: (p.models.find((m) => m.preferred) ?? p.models[0])?.id ?? "",
                    });
                }}
              >
                <option disabled value="">
                  Provider
                </option>
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <select
                aria-label="Model"
                disabled={disabled || !provider || timeline?.isWorking}
                value={model?.id ?? ""}
                onChange={(e) => update({ model: e.target.value })}
              >
                <option disabled value="">
                  Model
                </option>
                {provider?.models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
              {stop || (
                <button
                  className="primary send"
                  disabled={!canSend}
                  aria-label="Send message"
                  onClick={submit}
                >
                  <ArrowUp size={16} />
                </button>
              )}
            </div>
          </div>
          <div className="compose-hint">
            {!providers.length
              ? "No compatible provider available. Check Loopy settings."
              : draft.provider && !model
                ? "Choose an available provider and model."
                : editor.pending
                  ? "Sending…"
                  : (controls?.interactionMode === "plan" ? "Plan · " : "") +
                    {
                      "approval-required": "Approval required",
                      "auto-accept-edits": "Auto-accept edits",
                      "full-access": "Full access",
                      auto: "Auto",
                    }[mode]}
          </div>
        </>
      )}
    </div>
  );
}
