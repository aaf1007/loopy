import { researchResult } from "@t3tools/client-runtime/bot-jobs";
import { teamJobActive, type TeamJob } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { BookOpenIcon, ChevronDownIcon } from "lucide-react";

export function ResearchReceipt({
  job,
  stop,
  pending,
  retry,
}: {
  job: TeamJob;
  stop: () => void;
  pending: boolean;
  retry: () => void;
}) {
  const gt = useGT();
  const study = researchResult(job);
  if (!study) return null;
  const { question, answer, cited, sources, queued } = study;
  const { request, plan, phase } = job;
  const active = teamJobActive(job);
  const status = {
    running: queued ? gt("Queued") : gt("Working"),
    reviewing: gt("Checking results"),
    completed: gt("Finished"),
    stopped: gt("Stopped"),
    interrupted: gt("Interrupted"),
    partial: gt("Partial results"),
    failed: gt("No answer with valid citations. Check the model and sources before trying again."),
  }[phase];
  return (
    <div data-team-exchange="" className="flex min-w-0 flex-col items-start gap-1.25 wrap-anywhere">
      <div data-chat-text="" className="ms-auto mb-2">
        <p className="chat-markdown whitespace-pre-wrap" dir="auto">
          {question}
        </p>
      </div>
      <div data-chat-reply="">
        <p className="chat-markdown whitespace-pre-wrap" role="status" dir="auto">
          {answer ?? status}
        </p>
      </div>
      <div
        className="flex max-w-full flex-wrap items-start gap-2 text-xs text-(--chat-sub)"
        data-team-work=""
      >
        <details className="group max-w-full min-w-0">
          <summary className="inline-flex min-h-8 cursor-pointer list-none items-center gap-1.5 rounded-lg px-2 hover:bg-(--chat-hover)">
            <BookOpenIcon size={14} className="shrink-0" />
            {answer && sources.length > 1
              ? gt("{used} of {total} sources cited", { used: cited, total: sources.length })
              : gt("Sources")}
            <ChevronDownIcon size={13} className="shrink-0 group-open:rotate-180" />
          </summary>
          <div className="flex max-w-lg flex-col gap-3 px-2 pt-1 pb-2">
            <span className="text-(--chat-faint)">
              {plan.leadName} · {request.model.model} · {plan.host}
            </span>
            {sources.map(({ title, text, cited, label }) => (
              <div key={label}>
                <p className="font-medium text-(--chat-ink)">
                  {label} <bdi>{title}</bdi>
                  {answer && !cited && (
                    <span className="ms-2 font-normal text-(--chat-sub)">{gt("Not cited")}</span>
                  )}
                </p>
                <p
                  className="mt-1 max-h-44 overflow-auto text-caption leading-relaxed whitespace-pre-wrap select-text"
                  tabIndex={0}
                  dir="auto"
                >
                  {text}
                </p>
              </div>
            ))}
          </div>
        </details>
        {!active && phase !== "completed" && (
          <button type="button" className="team-work-fold" onClick={() => retry()}>
            {gt("Review request")}
          </button>
        )}
        {active && (
          <button
            type="button"
            className="team-work-fold"
            disabled={pending}
            onClick={() => stop()}
          >
            {gt("Stop")}
          </button>
        )}
      </div>
    </div>
  );
}
