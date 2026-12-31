import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, TeamAction, TeamJob } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { MailIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useEnvironment } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { AppMark } from "./AppMark";

type Change = Extract<TeamAction, { action: "reply" }>["change"];
export function TeamReplyDraft({
  environmentId,
  job,
}: {
  environmentId: EnvironmentId;
  job: TeamJob;
}) {
  const gt = useGT();
  const host = useEnvironment(environmentId);
  const allowed = useAtomValue(serverEnvironment.botsTeamAction.permissionAtom(environmentId));
  const submit = useAtomCommand(serverEnvironment.botsTeamAction, { reportFailure: false });
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState<number | null>(null);
  const [edit, setEdit] = useState<{ text: string; revision: number } | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  if (!allowed || !host?.serverConfig?.environment.capabilities.botTeamReplies) return null;
  const draft = job.replyDraft;
  const revision = draft?.revision ?? 0;
  const stale = edit && edit.revision !== revision;
  const error =
    failed || stale
      ? gt("This request changed or is no longer available. Review the current result.")
      : null;
  async function apply(change: Change) {
    if (pending || stale) return;
    setPending(true);
    setFailed(false);
    const reply = await submit({
      environmentId,
      input: {
        action: "reply",
        id: job.request.id,
        fingerprint: job.plan.fingerprint,
        revision,
        change,
      },
    });
    setPending(false);
    if (reply._tag === "Success") setEdit(null);
    else setFailed(true);
  }
  function start() {
    const writer = job.plan.members.find((member) => member.kind === "bot");
    const result = job.steps.find((step) => step.memberId === writer?.id)?.result;
    if (result) void apply({ type: "save", text: result });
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
        <div
          className="flex w-full flex-wrap items-center gap-1.5 text-xs text-(--chat-sub)"
          role="status"
        >
          <XIcon size={15} />
          {gt("Email discarded. Nothing sent.")}
          <button
            type="button"
            disabled={pending}
            className="cursor-pointer underline underline-offset-2"
            onClick={() => void apply({ type: "restore" })}
          >
            {gt("Restore draft")}
          </button>
        </div>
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
            {job.plan.projectTitle && (
              <div>
                <span>{gt("Project")}</span>
                <span>{job.plan.projectTitle}</span>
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
              className="messenger-solid"
              disabled={pending}
              onClick={() => void copy()}
            >
              {copied === revision
                ? gt("Copied")
                : copied === -1
                  ? gt("Could not copy")
                  : gt("Copy")}
            </button>
          </div>
        </div>
      )}
      {error && !edit && (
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
                  <span className="truncate">
                    {[job.plan.leadName, job.plan.projectTitle].filter(Boolean).join(" · ")}
                  </span>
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
