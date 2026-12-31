import { useAtomValue } from "@effect/atom-react";
import { dismissMailReceipt } from "@t3tools/client-runtime/bot-jobs";
import { useState, type ReactNode } from "react";
import type {
  BriefDraft,
  BriefDraftInput,
  BriefEntry,
  BriefSource,
  BotSummary,
  EnvironmentId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEnvironment } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { GmailReceipt } from "./GmailCard";
import { ReplyDraft } from "./TeamReplyDraft";
import { openBrief } from "./botPanel";

type InboxOwner = {
  environmentId: EnvironmentId;
  lead: BotSummary;
  onChange: (draft: BriefDraft | null) => void;
};

export function InboxReceipt({
  environmentId,
  lead,
  saved,
  onChange,
}: InboxOwner & { saved: BriefDraft }) {
  const gt = useGT();
  const host = useEnvironment(environmentId);
  const canEdit = useAtomValue(serverEnvironment.botsBriefDraft.permissionAtom(environmentId));
  const save = useAtomCommand(serverEnvironment.botsBriefDraft, { reportFailure: false });
  const [phase, setPhase] = useState<"idle" | "confirm" | "pending" | "error">("idle");
  const input = dismissMailReceipt(lead, saved);
  if (!input || !saved.mail) return null;
  const enabled =
    host?.connection.phase === "connected" &&
    host.entry.enabled &&
    host.serverConfig?.environment.capabilities.botBriefMail &&
    canEdit;
  const pending = phase === "pending";
  return (
    <GmailReceipt delivery={saved.mail} text={saved.text}>
      {enabled && (
        <div className="flex flex-wrap items-center justify-end gap-2 text-caption">
          {phase === "idle" ? (
            <button type="button" className="team-pill quiet" onClick={() => setPhase("confirm")}>
              {gt("Dismiss")}
            </button>
          ) : (
            <>
              <p className="w-full" role="status">
                {phase === "error"
                  ? gt("This request changed or is no longer available. Review the current result.")
                  : gt("Remove this receipt from Loopy? This won’t change anything in Gmail.")}
              </p>
              <button
                type="button"
                className="team-pill quiet"
                disabled={pending}
                onClick={() => setPhase("idle")}
              >
                {gt("Cancel")}
              </button>
              <button
                type="button"
                className="team-pill"
                disabled={pending || phase === "error"}
                onClick={async () => {
                  setPhase("pending");
                  const result = await save({ environmentId, input });
                  if (result._tag !== "Success") return setPhase("error");
                  onChange(null);
                }}
              >
                {saved.mail.state === "unknown" ? gt("I checked Gmail") : gt("Remove")}
              </button>
            </>
          )}
        </div>
      )}
    </GmailReceipt>
  );
}

export function InboxReply({
  environmentId,
  lead,
  entry,
  source,
  saved,
  onChange,
  children,
}: InboxOwner & {
  children?: ReactNode;
  entry: BriefEntry;
  source: BriefSource;
  saved: BriefDraft | undefined;
}) {
  const gt = useGT();
  const save = useAtomCommand(serverEnvironment.botsBriefDraft, { reportFailure: false });
  const [discarded, restore] = useState<string | null>(null);
  const mail = saved?.mail;
  if (mail && mail.state !== "review" && saved)
    return (
      <>
        <InboxReceipt
          key={saved.version + ":" + mail.state}
          environmentId={environmentId}
          lead={lead}
          saved={saved}
          onChange={onChange}
        />
        {children}
      </>
    );
  if (
    saved?.review ||
    saved?.missing ||
    saved?.calendarContext ||
    saved?.checkoutChecked ||
    (saved && saved.entryRevision !== entry.revision)
  )
    return (
      <>
        <div className="team-discarded">
          {gt("A newer reply arrived. Review your draft before using it.")}
          <button type="button" onClick={() => openBrief({ environmentId, botId: lead.id })}>
            {gt("Morning brief")}
          </button>
        </div>
        {children}
      </>
    );
  const draft = saved
    ? { text: saved.text, revision: saved.version, discarded: false, ...(mail ? { mail } : {}) }
    : discarded
      ? { text: discarded, revision: 0, discarded: true }
      : undefined;
  async function write(change: BriefDraftInput["change"]) {
    const reply = await save({
      environmentId,
      input: {
        id: lead.id,
        revision: lead.revision,
        entry: entry.id,
        entryRevision: entry.revision,
        source: { key: source.key, revision: source.revision },
        version: saved?.version ?? 0,
        change,
      },
    });
    if (reply._tag !== "Success") return false;
    restore(change.type === "discard" && saved ? saved.text : null);
    onChange(reply.value);
    return true;
  }
  return (
    <>
      {!draft && children}
      <ReplyDraft
        environmentId={environmentId}
        lead={lead}
        title={lead.name}
        sourceKey={source.key}
        reviewChanged={!!mail && mail.botRevision !== lead.revision}
        draft={draft}
        startText={gt("Thanks for reaching out. I’ll take a look and follow up.")}
        update={async (action) => {
          if (action.action === "mail")
            return write({
              type: action.command === "review" ? "reviewMail" : "confirmMail",
              text: action.text,
              envelope: action.envelope,
            });
          const change = action.change;
          if (change.type === "discard") return write({ type: "discard" });
          const text = change.type === "save" ? change.text : discarded;
          return !!text && write({ type: "keep", text });
        }}
      />
      {draft && children}
    </>
  );
}
