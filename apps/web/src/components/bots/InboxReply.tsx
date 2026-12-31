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
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { ReplyDraft } from "./TeamReplyDraft";
import { openBrief } from "./botPanel";

export function InboxReply({
  environmentId,
  lead,
  entry,
  source,
  saved,
  onChange,
  children,
}: {
  children?: ReactNode;
  environmentId: EnvironmentId;
  lead: BotSummary;
  entry: BriefEntry;
  source: BriefSource;
  saved: BriefDraft | undefined;
  onChange: (draft: BriefDraft | null) => void;
}) {
  const gt = useGT();
  const save = useAtomCommand(serverEnvironment.botsBriefDraft, { reportFailure: false });
  const [discarded, restore] = useState<string | null>(null);
  const mail = saved?.mail;
  const receipt = mail && mail.state !== "review";
  if (
    !receipt &&
    (saved?.review ||
      saved?.missing ||
      saved?.calendarContext ||
      saved?.checkoutChecked ||
      (saved && saved.entryRevision !== entry.revision))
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
