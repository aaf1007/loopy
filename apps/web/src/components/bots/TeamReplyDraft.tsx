import { useAtomValue } from "@effect/atom-react";
import { canDeliver, gmailFor } from "@t3tools/client-runtime/bot-jobs";
import type {
  EnvironmentId,
  BotSummary,
  GmailReview,
  TeamAction,
  TeamJob,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { MailIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { AppMark } from "./AppMark";
import { GmailEditor } from "./GmailEditor";
import { GmailCard } from "./GmailCard";
import { GoogleAccess } from "./GoogleAccess";
import { useBriefAccess } from "./useBriefAccess";

type Change = Extract<TeamAction, { action: "reply" }>["change"];
type Action =
  | { action: "reply"; change: Change }
  | Pick<Extract<TeamAction, { action: "mail" }>, "action" | "command" | "text" | "envelope">;

export function TeamReplyDraft({
  environmentId,
  job,
  lead,
}: {
  lead: BotSummary;
  environmentId: EnvironmentId;
  job: TeamJob;
}) {
  const allowed = useAtomValue(serverEnvironment.botsTeamAction.permissionAtom(environmentId));
  const submit = useAtomCommand(serverEnvironment.botsTeamAction, { reportFailure: false });
  const writer = job.plan.members.find((member) => member.kind === "bot");
  const startText = job.steps.find((step) => step.memberId === writer?.id)?.result;
  const target = {
    id: job.request.id,
    fingerprint: job.plan.fingerprint,
    revision: job.replyDraft?.revision ?? 0,
  };
  if (!allowed) return null;
  return (
    <ReplyDraft
      environmentId={environmentId}
      lead={lead}
      title={job.plan.leadName}
      project={job.plan.projectTitle}
      draft={job.replyDraft}
      startText={startText}
      update={async (action) =>
        (await submit({ environmentId, input: { ...target, ...action } }))._tag === "Success"
      }
    />
  );
}

export function ReplyDraft({
  environmentId,
  lead,
  title,
  project,
  draft,
  startText,
  sourceKey,
  reviewChanged = false,
  update,
}: {
  environmentId: EnvironmentId;
  lead: BotSummary;
  title: string;
  project?: string | null | undefined;
  sourceKey?: string;
  reviewChanged?: boolean;
  draft: TeamJob["replyDraft"];
  startText: string | null | undefined;
  update: (action: Action) => Promise<boolean>;
}) {
  const gt = useGT();
  const mail = draft?.mail;
  const { host, access, sourceError, google, canUseApps } = useBriefAccess(
    environmentId,
    draft && !draft.discarded && (!mail || mail.state === "review")
      ? sourceKey
        ? "inbox"
        : "mail"
      : null,
  );
  const grant = gmailFor(access, lead.id);
  const account = sourceKey && grant?.key !== sourceKey ? null : grant;
  const [checking, setChecking] = useState(false);
  const [blockedRevision, block] = useState<number | null>(null);
  const [compose, setCompose] = useState<{
    envelope: GmailReview;
    text: string;
    revision: number;
    editing: boolean;
  } | null>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState<number | null>(null);
  const [edit, setEdit] = useState<{ text: string; revision: number } | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const caps = host?.serverConfig?.environment.capabilities;
  if (!host || !(sourceKey ? caps?.botBriefMail : caps?.botTeamReplies)) return null;
  const revision = draft?.revision ?? 0;
  const blocked = blockedRevision === revision && mail?.state === "review";
  const editor = edit ?? compose;
  const stale = editor && editor.revision !== revision;
  const error =
    failed || stale
      ? gt("This request changed or is no longer available. Review the current result.")
      : null;
  async function act(input: Action) {
    if (pending || stale) return;
    setPending(true);
    setFailed(false);
    const saved = await update(input);
    setPending(false);
    if (!saved) {
      if (input.action === "mail" && input.command === "confirm") return block(revision);
      return setFailed(true);
    }
    setEdit(null);
    setCompose(null);
  }
  const apply = (change: Change) => act({ action: "reply", change });
  const previous = mail?.envelope;
  const renew =
    account &&
    previous &&
    account.key === previous.key &&
    account.from === previous.from &&
    account[previous.operation];
  function address() {
    if (!draft) return;
    setFailed(false);
    if (!account || (previous && !renew)) {
      setEdit({ text: draft.text, revision });
      return;
    }
    const { from, key, version } = account;
    const envelope: GmailReview = {
      from,
      key,
      version,
      to: previous?.to ?? "",
      subject: previous?.subject ?? "",
      operation: previous?.operation ?? (account.saveDraft ? "saveDraft" : "send"),
    };
    setCompose({
      envelope,
      text: draft.text,
      revision,
      editing: !reviewChanged && !blocked && !!previous && canDeliver(account, previous),
    });
  }
  function start() {
    if (startText) void apply({ type: "save", text: startText });
    else setEdit({ text: "", revision });
  }
  async function copy() {
    if (!draft) return;
    try {
      await navigator.clipboard.writeText(draft.text);
      setCopied(revision);
    } catch {
      setCopied(-1);
    }
  }
  return (
    <>
      {!draft ? (
        <button type="button" className="team-pill" disabled={pending} onClick={start}>
          <MailIcon size={15} />
          {gt("Draft a reply")}
        </button>
      ) : draft.discarded ? (
        <div className="team-discarded" role="status">
          <XIcon size={15} />
          {gt("Email discarded. Nothing sent.")}
          <button type="button" disabled={pending} onClick={() => void apply({ type: "restore" })}>
            {gt("Restore draft")}
          </button>
        </div>
      ) : mail ? (
        <GmailCard
          delivery={mail}
          text={draft.text}
          account={blocked || reviewChanged ? null : account}
          pending={pending}
          edit={blocked ? () => setEdit({ text: draft.text, revision }) : address}
          discard={() => void apply({ type: "discard" })}
          check={
            renew && !blocked ? address : google && canUseApps ? () => setChecking(true) : undefined
          }
          confirm={() => {
            if (!reviewChanged && !blocked && canDeliver(account, mail.envelope))
              void act({
                action: "mail",
                command: "confirm",
                envelope: mail.envelope,
                text: draft.text,
              });
          }}
        />
      ) : (
        <div className="team-mail">
          <div className="flex items-center gap-2.25">
            <AppMark app="gmail" size={19} />
            <strong>{gt("Private draft")}</strong>
          </div>
          <div className="team-mail-body">
            <div>
              <span>{gt("From")}</span>
              <span>{gt("Unassigned")}</span>
            </div>
            <div>
              <span>{gt("To")}</span>
              <span>{gt("Unassigned")}</span>
            </div>
            {project && (
              <div>
                <span>{gt("Project")}</span>
                <span>{project}</span>
              </div>
            )}
            <p dir="auto">{draft.text}</p>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2.25">
            <button
              type="button"
              className="team-pill quiet"
              disabled={pending}
              onClick={() => void apply({ type: "discard" })}
            >
              {gt("Discard")}
            </button>
            <button
              type="button"
              className="team-pill"
              disabled={pending}
              onClick={() => setEdit({ text: draft.text, revision })}
            >
              {gt("Edit")}
            </button>
            <button
              type="button"
              className={account ? "team-pill" : "messenger-solid"}
              disabled={pending}
              onClick={() => void copy()}
            >
              {copied === revision
                ? gt("Copied")
                : copied === -1
                  ? gt("Could not copy")
                  : gt("Copy")}
            </button>
            {account && (
              <button
                type="button"
                className="messenger-solid"
                disabled={pending}
                onClick={address}
              >
                {gt("Review email")}
              </button>
            )}
          </div>
        </div>
      )}
      {checking && google && canUseApps && (
        <Dialog open onOpenChange={setChecking}>
          <GoogleAccess
            key={lead.revision}
            bot={lead}
            host={host.label}
            environmentId={environmentId}
            kind="mail"
            access={access}
            failed={sourceError}
            back={() => setChecking(false)}
            review={
              blocked && renew
                ? {
                    envelope: previous,
                    resume: () => {
                      setChecking(false);
                      address();
                    },
                  }
                : undefined
            }
          />
        </Dialog>
      )}
      {compose && (
        <GmailEditor
          initial={compose}
          editing={compose.editing}
          account={account}
          pending={pending}
          error={error}
          close={() => setCompose(null)}
          review={(value) => void act({ action: "mail", command: "review", ...value })}
        />
      )}
      {error && !editor && (
        <p role="alert" className="messenger-note">
          {error}
        </p>
      )}
      {edit && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !pending) setEdit(null);
          }}
        >
          <DialogPopup variant="messenger" initialFocus={field}>
            <DialogTitle>{gt("Edit reply")}</DialogTitle>
            <form
              className="messenger-dialog-body"
              onSubmit={(event) => {
                event.preventDefault();
                if (edit.text.trim()) void apply({ type: "save", text: edit.text.trim() });
              }}
            >
              <div className="messenger-creation">
                <div className="flex items-center gap-2.25">
                  <AppMark app="gmail" size={18} />
                  <span className="truncate">{[title, project].filter(Boolean).join(" · ")}</span>
                </div>
                <label className="messenger-field">
                  {gt("Draft reply")}
                  <textarea
                    ref={field}
                    rows={6}
                    maxLength={4000}
                    value={edit.text}
                    disabled={pending}
                    onChange={(event) => setEdit({ ...edit, text: event.target.value })}
                  />
                </label>
                <p className="messenger-note">
                  {gt("This draft stays in Loopy. Saving won’t send it.")}
                </p>
              </div>
              {error && (
                <p role="alert" className="messenger-note">
                  {error}
                </p>
              )}
              <div className="messenger-actions">
                <button type="button" disabled={pending} onClick={() => setEdit(null)}>
                  {gt("Cancel")}
                </button>
                <button
                  type="submit"
                  className="messenger-solid"
                  disabled={pending || !!stale || !edit.text.trim()}
                >
                  {gt("Save draft")}
                </button>
              </div>
            </form>
          </DialogPopup>
        </Dialog>
      )}
    </>
  );
}
