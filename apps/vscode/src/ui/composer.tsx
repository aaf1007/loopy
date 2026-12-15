import { ChevronDown, Boxes, Paperclip, FileText, ArrowUp, Plus, Square, X } from "lucide-react";
import { memo, useLayoutEffect, useRef, useState } from "react";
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

const ModelOptions = memo(function ModelOptions({
  provider,
}: {
  provider: ChatAccess["providers"][number];
}) {
  return (
    <optgroup label={provider.name}>
      {provider.models.map((model) => (
        <option
          key={model.id}
          data-provider={provider.id}
          data-model={model.id}
          value={JSON.stringify([provider.id, model.id])}
        >
          {model.name}
        </option>
      ))}
    </optgroup>
  );
});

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
  startNew,
  editor,
  timeline,
  live,
  attach,
  request,
  respond,
}: {
  access: ChatAccess;
  startNew: boolean;
  editor: EditorState;
  timeline: ReadOnlyTimelineSnapshot | null;
  live: boolean;
  attach: () => void;
  request: ReadOnlyPendingRequest | undefined;
  respond: Respond;
}) {
  const [expanded, expand] = useState(startNew || Boolean(editor.draft));
  const [local, setLocal] = useState<Draft | null>(editor.draft);
  const message = useRef<HTMLTextAreaElement>(null);
  const focusNew = useRef(startNew);
  useLayoutEffect(() => {
    const input = message.current;
    if (!input || (!editor.focusMessage && !(expanded && focusNew.current))) return;
    focusNew.current = false;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }, [editor, expanded]);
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
        onClick={() => {
          focusNew.current = true;
          expand(true);
        }}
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
            <div className="attachments">
              {editor.attachments.map((file) => (
                <div key={file.id} className="editor-file">
                  <FileText size={14} />
                  <bdi>{file.label}</bdi>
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
            </div>
            <textarea
              ref={message}
              rows={2}
              placeholder={timeline ? "Message Loopy…" : "What should the agent do?"}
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
              <div className="model-picker">
                <Boxes size={15} aria-hidden />
                <span>
                  {provider && model ? provider.name + " · " + model.name : "Choose model"}
                </span>
                <ChevronDown size={13} aria-hidden />
                <select
                  aria-label="Provider and model"
                  disabled={disabled || timeline?.isWorking || !providers.length}
                  value={provider && model ? JSON.stringify([provider.id, model.id]) : ""}
                  onChange={(event) => {
                    const option = event.currentTarget.selectedOptions[0];
                    if (option?.dataset.provider && option.dataset.model)
                      update({ provider: option.dataset.provider, model: option.dataset.model });
                  }}
                >
                  <option disabled value="">
                    Choose model
                  </option>
                  {providers.map((p) => (
                    <ModelOptions key={p.id} provider={p} />
                  ))}
                </select>
              </div>
              {stop || (
                <button
                  className="send"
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
                  : null}
          </div>
        </>
      )}
    </div>
  );
}
