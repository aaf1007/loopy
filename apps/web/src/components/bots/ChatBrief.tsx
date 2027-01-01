import { useAtomValue } from "@effect/atom-react";
import { serverEnvironment } from "~/state/server";
import { useEnvironment } from "~/state/environments";
import { formatHostTime } from "@t3tools/client-runtime/bot-jobs";
import type {
  BriefAppsResult,
  BriefSource,
  BriefDraft,
  BriefEntry,
  EnvironmentId,
  BotSummary,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ArrowLeftIcon, ChevronLeftIcon, ChevronRightIcon, RefreshCwIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useBriefCoverageLabels } from "./useBriefAccess";
import { Tooltip, TooltipTrigger, TooltipPopup } from "../ui/tooltip";
import { useBriefHint } from "./draftPreview";
import { InboxReply } from "./InboxReply";
import { BriefEntryPreview } from "./BriefEntryPreview";

export type Preview = {
  source: BriefSource;
  zone: string;
  pending: boolean;
  result: BriefAppsResult | null;
};

function revealReply(node: HTMLDivElement | null) {
  node?.scrollIntoView({ block: "nearest" });
}

function revealReceipt(node: HTMLDivElement | null) {
  if (!node) return;
  revealReply(node);
  const view = node.ownerDocument.defaultView;
  if (!view || !node.querySelector("[data-repair-approval]")) return;
  const fit = () => {
    if (node.querySelector("[data-repair-approval]")) node.scrollIntoView({ block: "end" });
  };
  view.addEventListener("resize", fit);
  return () => view.removeEventListener("resize", fit);
}

export function ChatBrief({
  actions,
  receipt,
  environmentId,
  lead,
  onDraft,
  preview,
  back,
  refresh,
}: {
  actions: ReactNode;
  receipt: ReactNode;
  environmentId: EnvironmentId;
  lead: BotSummary;
  onDraft: (entry: BriefEntry, draft: BriefDraft | null) => void;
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
  const caps = useEnvironment(environmentId)?.serverConfig?.environment.capabilities;
  const write = useAtomValue(serverEnvironment.botsBriefDraft.permissionAtom(environmentId));
  const reply = write && caps?.botBriefMail;
  const saved = result?.drafts.find(
    (item) =>
      item.entry === entry?.id &&
      item.source.key === source.key &&
      item.source.revision === source.revision,
  );
  const author = mail && entry ? entry.excerpt.split("\n", 1)[0] : undefined;
  const time = (at: string) =>
    formatHostTime({ timeZone: zone, hostOffsetsMs: result?.hostOffsetsMs }, at, {
      hour: "numeric",
      minute: "2-digit",
    });
  const labels = useBriefCoverageLabels();
  const offer =
    mail && entry && reply && caps.botProjectChats
      ? gt("I can help with a reply or ask a coding agent to take a look.")
      : null;
  const attention = !!saved && (!saved.mail || saved.mail.state !== "confirmed");
  useBriefHint({
    environmentId,
    botId: lead.id,
    attention,
    label: attention
      ? gt("Review email")
      : (offer ?? (mail ? gt("Summarize my inbox") : gt("Today’s calendar"))),
  });
  const status = () => {
    if (pending) return gt("Checking…");
    if (state !== "checked") return labels[state ?? "incomplete"];
    if (!entry) return gt("No new items in the selected sources.");
    if (!mail) return gt("Today’s calendar");
    const sender = author?.replace(/\s*<[^<>]+>$/, "").trim();
    if (
      entries.length === 1 &&
      sender &&
      entry.title !== author &&
      entry.title !== "…" &&
      sender.length + entry.title.length <= 80 &&
      !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(sender + entry.title)
    ) {
      return gt("{sender} wrote about “{subject}”.", {
        sender: `\u2068${sender}\u2069`,
        subject: `\u2068${entry.title}\u2069`,
      });
    }
    return gt("Your inbox in the last 24 hours");
  };
  return (
    <section
      className="flex flex-col items-start text-(--chat-ink) wrap-anywhere"
      data-brief-preview={source.kind}
      aria-label={source.account}
    >
      <div data-chat-stamp className="sticky top-0 z-1 w-full bg-(--chat-wall) text-xs">
        <div className="flex h-5 items-center justify-between gap-1.5">
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-full hover:bg-(--chat-hover) hover:text-(--chat-ink)"
                />
              }
              aria-label={gt("Back")}
              onClick={back}
            >
              <ArrowLeftIcon size={15} />
            </TooltipTrigger>
            <TooltipPopup>{gt("Back")}</TooltipPopup>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger render={<span className="truncate" />}>
              {gt("Today")}
              {result && " " + time(result.observedAt)} · <bdi>{source.account}</bdi>
            </TooltipTrigger>
            <TooltipPopup>{source.account}</TooltipPopup>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-full hover:bg-(--chat-hover) hover:text-(--chat-ink) disabled:opacity-40"
                />
              }
              aria-label={gt("Refresh")}
              disabled={pending}
              onClick={() => {
                select(0);
                refresh();
              }}
            >
              <RefreshCwIcon size={14} />
            </TooltipTrigger>
            <TooltipPopup>{gt("Refresh")}</TooltipPopup>
          </Tooltip>
        </div>
      </div>
      <div data-chat-text="" className="mb-3.5 self-end">
        <span className="chat-markdown">
          {mail ? gt("Summarize my inbox.") : gt("What’s on my calendar?")}
        </span>
      </div>
      <div data-chat-reply="" role="status">
        <span className="chat-markdown">{status()}</span>
        {entries.length > 1 && (
          <ul data-brief-subjects="" className="mt-1 list-inside list-disc chat-markdown">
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
        <article
          className="mt-1.25 w-[min(358px,90%)] rounded-2xl rounded-es-md bg-(--chat-tile) px-3.75 py-3.25 text-sm"
          data-brief-entry=""
        >
          <BriefEntryPreview
            source={source}
            entry={entry}
            when={
              <>
                {entry.allDay ? gt("All day") : time(entry.at)}
                {!entry.allDay && entry.end && " – " + time(entry.end)}
              </>
            }
          />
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
      {mail && entry && offer && (
        <div data-chat-reply="" data-brief-offer="" className="mt-1.25">
          <span className="chat-markdown">{offer}</span>
        </div>
      )}
      {receipt && (
        <div ref={revealReceipt} data-messenger="work" className="mt-1.25 w-full scroll-mb-3.5">
          {receipt}
        </div>
      )}
      {mail && entry && (
        <>
          <div data-messenger="work" className="team-calls w-full">
            {reply ? (
              <InboxReply
                key={entry.id}
                lead={lead}
                environmentId={environmentId}
                entry={entry}
                source={source}
                saved={saved}
                onChange={(next) => onDraft(entry, next)}
              >
                {actions}
              </InboxReply>
            ) : (
              actions
            )}
          </div>
          {saved && (
            <div
              key={`${entry.id}:${saved.version}:${saved.mail?.state ?? "draft"}`}
              ref={revealReply}
              aria-hidden="true"
            />
          )}
        </>
      )}
    </section>
  );
}
