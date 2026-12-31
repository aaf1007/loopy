import { useAtomValue } from "@effect/atom-react";
import { useState } from "react";
import { useGT } from "gt-react";
import { formatBriefEnd, formatHostTime, replyTimeContext } from "@t3tools/client-runtime/bot-jobs";
import type {
  BotSummary,
  BriefAccess,
  BriefAppsResult,
  BriefDecision,
  BriefDraft,
  BriefEntry,
  EnvironmentId,
  FixJob,
} from "@t3tools/contracts";
import { useEnvironment } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { ChevronDownIcon } from "lucide-react";
import { BriefEntryPreview } from "./BriefEntryPreview";
import { InboxReceipt, InboxReply } from "./InboxReply";
import { GmailReceipt } from "./GmailCard";
import { Textarea } from "../ui/textarea";

type LocalEdit = {
  version: number;
  entryRevision: number;
  text: string;
  calendarContext: string | undefined;
  checkoutChecked: boolean;
};
type EditProps = { edit: LocalEdit | undefined; onEdit: (value: LocalEdit | null) => void };

const editKey = (entry: BriefEntry) => entry.source + ":" + entry.id;

// Refresh can briefly hide the entire result while the host rechecks access.
export function useReplyEdits() {
  const [edits, setEdits] = useState<ReadonlyMap<string, LocalEdit>>(() => new Map());
  const forEntry = (entry: BriefEntry): EditProps => {
    const key = editKey(entry);
    return {
      edit: edits.get(key),
      onEdit: (value) =>
        setEdits((previous) => {
          const next = new Map(previous);
          if (value) next.set(key, value);
          else next.delete(key);
          return next;
        }),
    };
  };
  return {
    forEntry,
    entries: (source: string) =>
      [...edits.keys()].flatMap((key) =>
        key.startsWith(source + ":") ? [key.slice(source.length + 1)] : [],
      ),
    has: (entry: BriefEntry) => edits.has(editKey(entry)),
    count: edits.size,
    dirty: edits.size > 0,
  };
}

export function HiddenReplyNotice() {
  const gt = useGT();
  return (
    <p role="status" className="my-2 text-xs text-warning-foreground">
      {gt(
        "Some unsaved replies are hidden. Run the brief with their original sources to see them again.",
      )}
    </p>
  );
}

export function BriefReply({
  inline,
  bot,
  environmentId,
  entry,
  decision,
  result,
  access,
  saved,
  missingEdit,
  edit,
  onEdit,
  job,
  zone,
  onChange,
}: EditProps & {
  inline?: boolean;
  job: Pick<FixJob, "jobId" | "phase" | "revision" | "baselineId" | "afterId"> | undefined;
  bot: BotSummary;
  environmentId: EnvironmentId;
  entry: BriefEntry;
  decision: BriefDecision;
  result: BriefAppsResult;
  access: BriefAccess;
  saved?: BriefDraft | undefined;
  missingEdit?: boolean;
  zone: string;
  onChange: (draft: BriefDraft | null) => void;
}) {
  const gt = useGT();
  const receipt = saved?.mail && saved.mail.state !== "review" ? saved.mail : undefined;
  const missing = missingEdit || saved?.missing;
  const source = access.sources.find((s) => s.key === entry.source);
  const others = decision.related.flatMap((ref) =>
    result.entries.filter((item) => item.id === ref.entry && item.source === ref.source),
  );
  const isMail = decision.kind === "request" || decision.kind === "reply";
  const times = { timeZone: zone, hostOffsetsMs: result.hostOffsetsMs };
  const time = (at: string) => formatHostTime(times, at, { hour: "numeric", minute: "2-digit" });
  const date = (at: string) =>
    formatHostTime(times, at, { dateStyle: "medium", timeStyle: "short" });
  const when = (item: BriefEntry) => {
    // A missing message has no known date. Its entry only carries the time of this brief.
    if (item === entry && missing) return gt("Message unavailable");
    if (item.allDay)
      return gt("{date} · All day", {
        date: formatHostTime(times, item.at, { dateStyle: "medium" }),
      });
    return (
      date(item.at) +
      (item.end ? " – " + formatBriefEnd(times, { start: item.at, end: item.end }) : "")
    );
  };
  const suggested = decision.suggested;
  const latestEnd = others
    .flatMap((item) => (item.end ? [item.end] : []))
    .sort((a, b) => Date.parse(a) - Date.parse(b))
    .at(-1);
  const prompt =
    suggested && latestEnd
      ? gt("Could we meet at {time} instead? I’m booked until {end}.", {
          time: time(suggested),
          end: time(latestEnd),
        })
      : entry.meeting
        ? gt("Could we find another time? I’ll check my calendar and get back to you.")
        : gt("Thanks for reaching out. I’ll take a look and follow up.");
  const version = saved?.version ?? 0;
  const text = edit?.text ?? saved?.text ?? prompt;
  const conflict = !missingEdit && !!edit && edit.version !== version;
  const incoming =
    missing ||
    saved?.review ||
    (saved && saved.entryRevision !== entry.revision) ||
    (!!edit && edit.entryRevision !== entry.revision);
  const calendar = access.sources.find(
    (source) =>
      source.kind === "calendar" &&
      result.coverage.some((item) => item.key === source.key && item.state === "checked"),
  );
  const calendarContext = entry.meeting
    ? replyTimeContext(times, calendar, suggested, latestEnd)
    : undefined;
  const calendarChanged =
    !!entry.meeting &&
    !!(edit || saved) &&
    (edit ? edit.calendarContext : saved?.calendarContext) !== calendarContext;
  const checkoutChecked = !!job?.afterId && (job.phase === "verified" || job.phase === "kept");
  // A missing result can mean lost access or a card that aged out of Home.
  const invalidated =
    !checkoutChecked && !!(job?.baselineId || edit?.checkoutChecked || saved?.checkoutChecked);
  const reviewKey = JSON.stringify([
    !!missing,
    version,
    entry.revision,
    calendarContext,
    invalidated ? [job?.jobId, job?.revision] : null,
  ]);
  const [status, setStatus] = useState("");
  const [reviewed, setReviewed] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const discarded = dismissed && !saved;
  const needsReview = !!(incoming || invalidated || calendarChanged) && reviewed !== reviewKey;
  const disabled = conflict || needsReview || saving || !text.trim();
  const allowed = useAtomValue(serverEnvironment.botsBriefDraft.permissionAtom(environmentId));
  const host = useEnvironment(environmentId);
  const review =
    isMail &&
    saved?.mail?.state === "review" &&
    !edit &&
    !incoming &&
    !saved.checkoutChecked &&
    !saved.calendarContext &&
    !invalidated &&
    !calendarChanged &&
    source?.kind === "mail" &&
    !source.sample &&
    source.revision === saved.source.revision &&
    allowed &&
    host?.entry.enabled &&
    host.connection.phase === "connected" &&
    host.serverConfig?.environment.capabilities.botBriefMail;
  const save = useAtomCommand(serverEnvironment.botsBriefDraft, { reportFailure: false });
  async function change(type: "keep" | "discard") {
    if (saving || conflict || (type === "keep" && (disabled || missing))) return;
    setSaving(true);
    setStatus("");
    if (type === "discard" && !saved) {
      onEdit(null);
      setDismissed(true);
      setSaving(false);
      return;
    }
    const reply = await save({
      environmentId,
      input: {
        id: bot.id,
        revision: bot.revision,
        source: { key: entry.source, revision: source?.revision ?? 1 },
        entry: entry.id,
        version,
        entryRevision: entry.revision,
        change:
          type === "discard"
            ? { type }
            : {
                type,
                text,
                ...(calendarContext ? { calendarContext } : {}),
                ...(checkoutChecked ? { checkoutChecked: true as const } : {}),
              },
      },
    });
    setSaving(false);
    if (reply._tag !== "Success") {
      setStatus(
        gt(
          "Couldn’t save. Your edit is still here. Check access or refresh to see changes from another device.",
        ),
      );
      return;
    }
    onEdit(null);
    onChange(reply.value);
    setDismissed(type === "discard");
    setStatus(type === "keep" ? gt("Kept on this host") : gt("Discarded"));
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus(gt("Copied"));
    } catch {
      setStatus(gt("Select the text and copy it manually."));
    }
  }
  const detail = entry.meeting
    ? others.length
      ? gt("{time} overlaps with {event}", {
          time: time(entry.meeting.start),
          event: others.map((item) => item.title).join(", "),
        })
      : gt("Requested for {time}", { time: time(entry.meeting.start) })
    : decision.kind === "overlap"
      ? gt("Overlaps with {event}", { event: others.map((item) => item.title).join(", ") })
      : missing || entry.allDay
        ? when(entry)
        : date(entry.at);
  const preview = inline && source && !missing && !source.sample ? source : undefined;
  const editor = isMail && !receipt && !review && !discarded;
  const inlineAccount = preview && editor && !entry.meeting;
  return (
    <details
      data-brief-entry={preview ? "" : undefined}
      className={
        preview
          ? "group w-full rounded-2xl rounded-es-md bg-(--chat-tile) px-3.75 py-3.25 text-sm wrap-anywhere"
          : "rounded-xl bg-background px-3 py-2"
      }
    >
      {preview ? (
        <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
          <BriefEntryPreview
            source={preview}
            entry={entry}
            when={
              <>
                {detail}
                {entry.due ? gt(" · Due {time}", { time: date(entry.due) }) : ""}
              </>
            }
            expand={
              <span className="ms-auto inline-flex shrink-0 items-center gap-1">
                <span data-brief-back>{gt("Back")}</span>
                <ChevronDownIcon aria-hidden size={14} className="group-open:rotate-180" />
              </span>
            }
          />
        </summary>
      ) : (
        <summary className="cursor-pointer text-sm">
          <span className="font-medium">{entry.title}</span>
          <span className="ms-2 text-xs text-muted-foreground">
            {source?.label ?? gt("Selected text")}
          </span>
          <span className="ms-4 block text-xs text-muted-foreground">
            {detail}
            {entry.due ? gt(" · Due {time}", { time: date(entry.due) }) : ""}
          </span>
        </summary>
      )}
      <div className="mt-2 space-y-2">
        {preview && !inlineAccount && (
          <p className="text-xs text-muted-foreground">
            <bdi>{preview.account}</bdi> · {when(entry)}
          </p>
        )}
        {(preview ? others : [entry, ...others]).map((item) => (
          <div key={item.source + ":" + item.id} className="border-l-2 border-border pl-2 text-xs">
            <span className="font-medium">{item.title}</span>
            <span className="ms-1 text-muted-foreground">
              {access.sources.find((s) => s.key === item.source)?.account} · {when(item)}
            </span>
            {item.excerpt && (
              <p className="mt-0.5 whitespace-pre-line wrap-anywhere">{item.excerpt}</p>
            )}
          </div>
        ))}
        {receipt && saved && (
          <div data-messenger="work" className="team-calls">
            {edit ? (
              <GmailReceipt delivery={receipt} text={saved.text} />
            ) : (
              <InboxReceipt
                key={saved.version + ":" + receipt.state}
                environmentId={environmentId}
                lead={bot}
                saved={saved}
                onChange={onChange}
              />
            )}
            {edit && (
              <div className="space-y-2 text-xs">
                <strong>{gt("Unsaved reply")}</strong>
                <blockquote className="border-s-2 border-border ps-2 whitespace-pre-wrap wrap-anywhere">
                  {edit.text}
                </blockquote>
                <Button size="pill" variant="outline" onClick={() => onEdit(null)}>
                  {gt("Use latest")}
                </Button>
              </div>
            )}
          </div>
        )}
        {review && (
          <div data-messenger="work" className="team-calls">
            <InboxReply
              environmentId={environmentId}
              lead={bot}
              entry={entry}
              source={source}
              saved={saved}
              onChange={(next) => {
                setDismissed(!next);
                setStatus(next ? "" : gt("Discarded"));
                onChange(next);
              }}
            />
          </div>
        )}
        {editor && (
          <>
            <label className="block text-xs font-medium">
              {gt("Private reply")}
              {inlineAccount && (
                <bdi className="ms-2 font-normal text-(--chat-faint)">{preview.account}</bdi>
              )}
              <Textarea
                aria-label={gt("Private reply")}
                size="sm"
                rows={3}
                disabled={saving}
                value={text}
                maxLength={4000}
                onChange={(e) => {
                  if (checkoutChecked) setReviewed(null);
                  onEdit({
                    text: e.target.value,
                    version: edit?.version ?? version,
                    entryRevision: edit?.entryRevision ?? entry.revision,
                    checkoutChecked:
                      checkoutChecked || !!edit?.checkoutChecked || !!saved?.checkoutChecked,
                    calendarContext: edit
                      ? edit.calendarContext
                      : saved
                        ? saved.calendarContext
                        : calendarContext,
                  });
                  setStatus("");
                }}
              />
            </label>
            {conflict ? (
              <div role="alert" className="space-y-1 text-xs text-warning-foreground">
                <p>{gt("This draft changed on another device. Choose which version to edit.")}</p>
                {saved && (
                  <blockquote className="border-s-2 border-border ps-2 whitespace-pre-wrap wrap-anywhere text-foreground">
                    {saved.text}
                  </blockquote>
                )}
                <div className="flex flex-wrap gap-1">
                  <Button
                    size="pill"
                    variant="outline"
                    onClick={() => {
                      onEdit(null);
                      setStatus("");
                    }}
                  >
                    {gt("Use latest")}
                  </Button>
                  <Button
                    size="pill"
                    variant="outline"
                    onClick={() => {
                      onEdit({ ...edit, version });
                      setStatus("");
                    }}
                  >
                    {gt("Use my edit")}
                  </Button>
                </div>
              </div>
            ) : needsReview ? (
              <div role="alert" className="text-xs text-warning-foreground">
                {incoming && (
                  <p>
                    {missing
                      ? gt(
                          "Loopy couldn’t find this message in your Inbox. Copy your draft or discard it.",
                        )
                      : gt("A newer reply arrived. Review your draft before using it.")}
                  </p>
                )}
                {calendarChanged && (
                  <p>{gt("Calendar availability changed. Check the time in your reply.")}</p>
                )}
                {invalidated && (
                  <p>{gt("The checkout changed. Review this reply before copying it.")}</p>
                )}
                <Button size="pill" variant="outline" onClick={() => setReviewed(reviewKey)}>
                  {gt("I reviewed it")}
                </Button>
              </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-1">
              <Button
                size="pill"
                variant="inverse"
                disabled={disabled || !!missing}
                onClick={() => void change("keep")}
              >
                {gt("Keep")}
              </Button>
              <Button size="pill" variant="outline" disabled={disabled} onClick={() => void copy()}>
                {gt("Copy")}
              </Button>
              <Button
                size="pill"
                variant="ghost-muted"
                disabled={saving || conflict}
                onClick={() => void change("discard")}
              >
                {gt("Discard")}
              </Button>
              <span className="text-xs text-muted-foreground">
                {gt("Only on this host. Nothing is sent.")}
              </span>
            </div>
          </>
        )}
        {discarded && (
          <Button
            size="pill"
            variant="outline"
            onClick={() => {
              setDismissed(false);
              setStatus("");
            }}
          >
            {gt("New draft")}
          </Button>
        )}
        {status && !receipt && !conflict && !needsReview && (
          <p role="status" className="text-xs">
            {status}
          </p>
        )}
      </div>
    </details>
  );
}
