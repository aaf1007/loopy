import "./question.css";

import { useId, useState } from "react";
import type { Answers, Pending } from "../t3/thread.ts";

type Props = {
  pending: Pending;
  submit: (answers: Answers) => Promise<void>;
};

type Choice = { selected: string[]; custom: string };

export function Question({ pending, submit }: Props) {
  const group = useId();
  const [choices, setChoices] = useState<Record<string, Choice>>(() =>
    Object.fromEntries(
      pending.questions.map((question) => [
        question.id,
        {
          selected: question.initialAnswer ? [question.initialAnswer] : [],
          custom: "",
        },
      ]),
    ),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function update(id: string, update: Partial<Choice>) {
    setChoices((current) => ({
      ...current,
      [id]: { selected: [], custom: "", ...current[id], ...update },
    }));
    setError("");
  }

  async function answer(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const answers: Answers = {};
    for (const question of pending.questions) {
      const choice = choices[question.id] ?? { selected: [], custom: "" };
      const selected = choice.custom.trim()
        ? [...choice.selected, choice.custom.trim()]
        : choice.selected;
      const min = question.minSelections ?? (question.required === false ? 0 : 1);
      const max = question.multiSelect ? (question.maxSelections ?? Infinity) : 1;
      if (selected.length < min || selected.length > max) {
        setError(
          selected.length < min
            ? `Choose at least ${min} ${min === 1 ? "answer" : "answers"} for “${question.header || question.question}”.`
            : `Choose up to ${max} ${max === 1 ? "answer" : "answers"} for “${question.header || question.question}”.`,
        );
        return;
      }
      if (selected.length) answers[question.id] = question.multiSelect ? selected : selected[0]!;
    }
    setBusy(true);
    setError("");
    try {
      await submit(answers);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not submit your answer.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="stack question-form" onSubmit={answer} aria-label="Answer T3 question">
      {pending.questions.map((question, index) => {
        const choice = choices[question.id] ?? { selected: [], custom: "" };
        const legend = question.header || `Question ${index + 1}`;
        const toggle = (value: string, checked: boolean) => {
          if (!question.multiSelect) {
            update(question.id, { selected: checked ? [value] : [] });
          } else {
            const next = checked
              ? [...choice.selected, value]
              : choice.selected.filter((item) => item !== value);
            update(question.id, { selected: next });
          }
        };
        return (
          <fieldset className="stack question-field" key={question.id}>
            <legend>{legend}</legend>
            <p className="question-prompt">{question.question}</p>
            {question.options.map((option, optionIndex) => {
              const value = option.value ?? option.label;
              const inputId = `${group}-${index}-${optionIndex}`;
              return (
                <label className="question-option" htmlFor={inputId} key={value}>
                  <input
                    id={inputId}
                    type={question.multiSelect ? "checkbox" : "radio"}
                    name={`${group}-${index}`}
                    value={value}
                    checked={choice.selected.includes(value)}
                    onChange={(event) => toggle(value, event.target.checked)}
                    disabled={busy}
                  />
                  <span className="question-option-copy">
                    <span>{option.label}</span>
                    {option.description && option.description !== option.label && (
                      <span className="muted question-description">{option.description}</span>
                    )}
                  </span>
                </label>
              );
            })}
            {question.allowCustomAnswer && (
              <label className="stack question-custom">
                <span>{question.multiSelect ? "Add another answer" : "Your answer"}</span>
                <input
                  className="question-input"
                  value={choice.custom}
                  onChange={(event) =>
                    update(question.id, {
                      custom: event.target.value,
                      ...(!question.multiSelect ? { selected: [] } : {}),
                    })
                  }
                  disabled={busy}
                  aria-label={`${legend}: custom answer`}
                />
              </label>
            )}
            {question.multiSelect &&
              (question.minSelections !== undefined || question.maxSelections !== undefined) && (
                <p className="muted question-limit">
                  {question.minSelections !== undefined
                    ? `Choose at least ${question.minSelections}`
                    : "Choose"}
                  {question.maxSelections !== undefined
                    ? `${question.minSelections !== undefined ? " and " : ""}up to ${question.maxSelections}`
                    : ""}
                  .
                </p>
              )}
          </fieldset>
        );
      })}
      {error && (
        <p className="question-error" role="alert">
          {error}
        </p>
      )}
      <div className="actions question-actions">
        <button className="primary" type="submit" disabled={busy}>
          {busy ? "Submitting…" : "Submit answer"}
        </button>
      </div>
    </form>
  );
}
