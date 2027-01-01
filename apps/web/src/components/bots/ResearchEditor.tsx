import {
  MAX_RESEARCH_EXCERPT,
  MAX_RESEARCH_SOURCES,
  MAX_RESEARCH_TITLE,
  MAX_TEAM_BRIEF_LENGTH,
  type ResearchSources,
  type BotSummary,
  type TeamRequest,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { PlusIcon, XIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { randomUUID } from "~/lib/utils";

function blank() {
  return { id: randomUUID(), title: "", text: "" };
}

export function ResearchEditor({
  lead,
  initial,
  ready,
  pending,
  preview,
  close,
  error,
  children,
}: {
  lead: BotSummary;
  initial?: Pick<TeamRequest, "briefs" | "research"> | undefined;
  ready: boolean;
  pending: boolean;
  preview: (request: Omit<TeamRequest, "model">) => void;
  close: () => void;
  error: string | null;
  children: ReactNode;
}) {
  const gt = useGT();
  const [id] = useState(() => randomUUID());
  const [question, setQuestion] = useState(initial?.briefs[0]?.text ?? "");
  const [rows, edit] = useState(
    () => initial?.research?.map((source) => ({ ...source, id: randomUUID() })) ?? [blank()],
  );
  const research: ResearchSources = rows.map(({ title, text }) => ({
    title: title.trim(),
    text: text.trim(),
  }));
  const valid =
    !!question.trim() &&
    question.length <= MAX_TEAM_BRIEF_LENGTH &&
    research.every(({ title, text }) => title && text) &&
    rows.every((row) => row.text.length <= MAX_RESEARCH_EXCERPT);
  function update(id: string, change: { title: string } | { text: string }) {
    edit(rows.map((row) => (row.id === id ? { ...row, ...change } : row)));
  }
  function review() {
    if (!ready || !valid || pending) return;
    const member = { id: lead.id, revision: lead.revision };
    preview({
      id,
      lead: member,
      draft: false,
      threadId: null,
      projectId: null,
      briefs: [{ member, text: question.trim() }],
      research,
    });
  }
  return (
    <>
      <fieldset disabled={pending} className="flex min-w-0 flex-col gap-3.5">
        <p className="messenger-note">
          {gt(
            "One model request. Only the question and sources you add here are shared. No web or app access.",
          )}
        </p>
        <label className="messenger-field">
          {gt("Question")}
          <textarea
            rows={2}
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            aria-label={gt("Question")}
            aria-invalid={question.length > MAX_TEAM_BRIEF_LENGTH}
            placeholder={gt("What are you looking into?")}
          />
          {question.length > MAX_TEAM_BRIEF_LENGTH && (
            <span role="alert">
              {question.length} / {MAX_TEAM_BRIEF_LENGTH}
            </span>
          )}
        </label>
        {rows.map(({ id, title, text }, i) => {
          const number = i + 1;
          const name = gt("Source {number}", { number });
          return (
            <div className="messenger-field" key={id}>
              <div className="flex items-center justify-between gap-2">
                <label htmlFor={id}>{name}</label>
                {rows.length > 1 && (
                  <button
                    type="button"
                    aria-label={gt("Remove {name}", { name })}
                    className="flex size-7 cursor-pointer items-center justify-center rounded-full text-(--chat-sub) hover:bg-(--chat-hover)"
                    onClick={() => edit(rows.filter((row) => row.id !== id))}
                  >
                    <XIcon size={15} />
                  </button>
                )}
              </div>
              <input
                id={id}
                value={title}
                placeholder={gt("Name")}
                maxLength={MAX_RESEARCH_TITLE}
                onChange={(event) => update(id, { title: event.target.value })}
              />
              <textarea
                aria-label={gt("Excerpt {number}", { number })}
                placeholder={gt("Paste an excerpt")}
                rows={3}
                aria-invalid={text.length > MAX_RESEARCH_EXCERPT}
                value={text}
                onChange={(event) => update(id, { text: event.target.value })}
              />
              {text.length > MAX_RESEARCH_EXCERPT && (
                <span role="alert">
                  {text.length} / {MAX_RESEARCH_EXCERPT}
                </span>
              )}
            </div>
          );
        })}
        {rows.length < MAX_RESEARCH_SOURCES && (
          <button
            type="button"
            className="flex min-h-8 cursor-pointer items-center gap-1.5 self-start rounded-lg px-2 text-sm hover:bg-(--chat-hover)"
            onClick={() => edit([...rows, blank()])}
          >
            <PlusIcon size={15} />
            {gt("Add source")}
          </button>
        )}
        {children}
        {error && (
          <p role="alert" className="messenger-note">
            {error}
          </p>
        )}
      </fieldset>
      <div className="messenger-actions">
        <button type="button" onClick={close} disabled={pending}>
          {gt("Cancel")}
        </button>
        <button
          type="button"
          onClick={review}
          className="messenger-solid"
          disabled={!ready || !valid || pending}
        >
          {gt("Preview")}
        </button>
      </div>
    </>
  );
}
