import { formatHostTime } from "@t3tools/client-runtime/bot-jobs";
import type { BriefAppsResult, BriefSource } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ArrowLeftIcon, ChevronLeftIcon, ChevronRightIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";
import { useBriefCoverageLabels } from "./useBriefAccess";
import { AppMark } from "./AppMark";

export type Preview = {
  source: BriefSource;
  zone: string;
  pending: boolean;
  result: BriefAppsResult | null;
};

export function ChatBrief({
  preview,
  back,
  refresh,
}: {
  preview: Preview;
  back: () => void;
  refresh: () => void;
}) {
  const gt = useGT();
  const { source, zone, pending, result } = preview;
  const mail = source.kind === "mail";
  const [index, select] = useState(0);
  const coverage = result?.coverage.find((item) => item.key === source.key);
  const state = coverage?.state;
  const entries =
    result && (state === "checked" || state === "truncated")
      ? result.entries
          .filter((entry) => entry.source === source.key && !entry.cancelled)
          .sort((a, b) =>
            mail ? Date.parse(b.at) - Date.parse(a.at) : Date.parse(a.at) - Date.parse(b.at),
          )
      : [];
  const entry = entries[index];
  const [author, ...lines] = mail && entry ? entry.excerpt.split("\n") : [];
  const summary = mail ? lines.join("\n") : entry?.excerpt;
  const time = (at: string) =>
    formatHostTime({ timeZone: zone, hostOffsetsMs: result?.hostOffsetsMs }, at, {
      hour: "numeric",
      minute: "2-digit",
    });
  const labels = useBriefCoverageLabels();
  const status = () => {
    if (pending) return gt("Checking…");
    if (state !== "checked") return labels[state ?? "incomplete"];
    if (!entry) return gt("No new items in the selected sources.");
    return mail ? gt("Your inbox in the last 24 hours") : gt("Today’s calendar");
  };
  return (
    <section
      className="flex flex-col items-start text-(--chat-ink) wrap-anywhere"
      aria-label={source.account}
    >
      <div data-chat-stamp className="w-full text-center text-xs">
        {gt("Today")}
        {result && " " + time(result.observedAt)}
      </div>
      <div data-chat-text="" className="mb-3.5 self-end">
        <span className="chat-markdown">
          {mail ? gt("Summarize my inbox") : gt("What’s on my calendar?")}
        </span>
      </div>
      <div data-chat-reply="" role="status">
        <span className="chat-markdown">{status()}</span>
        {entries.length > 1 && (
          <ul className="mt-1 list-inside list-disc chat-markdown">
            {entries.slice(0, 3).map((item) => (
              <li key={item.id}>
                {!mail && !item.allDay && time(item.at) + " · "}
                <bdi>{item.title}</bdi>
              </li>
            ))}
          </ul>
        )}
      </div>
      {entry && (
        <article className="mt-1.25 w-[min(358px,90%)] rounded-2xl rounded-es-md bg-(--chat-tile) px-3.75 py-3.25 text-sm">
          <div className="flex items-center gap-2.25 text-xs text-(--chat-sub)">
            <AppMark app={mail ? "gmail" : "calendar"} size={16} />
            <span>
              <bdi>{author || source.account}</bdi> ·{" "}
              {entry.allDay ? gt("All day") : time(entry.at)}
              {!entry.allDay && entry.end && " – " + time(entry.end)}
            </span>
          </div>
          <strong dir="auto" className="mt-2.25 mb-0.75 block">
            {entry.title}
          </strong>
          {summary && (
            <p dir="auto" className="text-(--chat-sub) whitespace-pre-line">
              {summary}
            </p>
          )}
          {entries.length > 1 && (
            <div className="mt-2 flex items-center gap-2 text-xs text-(--chat-sub)">
              <button
                className="grid size-7 cursor-pointer place-items-center rounded-full hover:bg-(--chat-hover) disabled:opacity-40"
                aria-label={gt("Previous")}
                type="button"
                disabled={!index}
                onClick={() => select(index - 1)}
              >
                <ChevronLeftIcon size={15} />
              </button>
              <span aria-live="polite">
                {gt("{current} of {total}", { current: index + 1, total: entries.length })}
              </span>
              <button
                className="grid size-7 cursor-pointer place-items-center rounded-full hover:bg-(--chat-hover) disabled:opacity-40"
                aria-label={gt("Next")}
                type="button"
                disabled={index + 1 === entries.length}
                onClick={() => select(index + 1)}
              >
                <ChevronRightIcon size={15} />
              </button>
            </div>
          )}
        </article>
      )}
      <div data-messenger="work" className="team-calls">
        <button type="button" className="team-pill" onClick={back}>
          <ArrowLeftIcon size={14} />
          {gt("Back")}
        </button>
        <button
          type="button"
          className="team-pill"
          disabled={pending}
          onClick={() => {
            select(0);
            refresh();
          }}
        >
          <RefreshCwIcon size={14} />
          {gt("Refresh")}
        </button>
        <span className="messenger-note" dir="ltr">
          {source.account}
        </span>
      </div>
    </section>
  );
}
