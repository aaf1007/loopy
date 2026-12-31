import { canDeliver, type GmailAccount } from "@t3tools/client-runtime/bot-jobs";
import { GmailMessage, type GmailReview } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { useRef, useState } from "react";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { AppMark } from "./AppMark";

const valid = Schema.is(GmailMessage);
type Mail = { envelope: GmailReview; text: string };

export function GmailEditor({
  initial,
  account,
  editing,
  pending,
  error,
  review,
  close,
}: {
  initial: Mail;
  account: GmailAccount | null;
  editing: boolean;
  pending: boolean;
  error: string | null;
  review: (message: Mail) => void;
  close: () => void;
}) {
  const gt = useGT();
  const [envelope, setEnvelope] = useState(initial.envelope);
  const [text, setText] = useState(initial.text);
  const [details, showDetails] = useState(!editing);
  const recipient = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLTextAreaElement>(null);
  const stale = !canDeliver(account, envelope);
  const message = { ...envelope, to: envelope.to.trim(), subject: envelope.subject.trim() };
  const disabled = pending || stale || !!error || !valid({ ...message, text: text.trim() });
  const sending = envelope.operation === "send";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) close();
      }}
    >
      <DialogPopup variant="messenger" initialFocus={editing ? body : recipient}>
        <DialogTitle>{editing ? gt("Edit reply") : gt("Review email")}</DialogTitle>
        <form
          className="messenger-dialog-body"
          onSubmit={(event) => {
            event.preventDefault();
            if (!disabled) review({ envelope: message, text: text.trim() });
          }}
        >
          <div className="messenger-creation">
            {details ? (
              <>
                <div className="flex items-center gap-2.25 wrap-anywhere">
                  <AppMark app="gmail" size={18} />
                  <span>{envelope.from}</span>
                </div>
                {account?.saveDraft && account.send && (
                  <div className="messenger-segments" role="group" aria-label={gt("Review email")}>
                    {(["saveDraft", "send"] as const).map((operation) => (
                      <button
                        type="button"
                        key={operation}
                        aria-pressed={operation === envelope.operation}
                        disabled={pending || stale}
                        onClick={() => setEnvelope({ ...envelope, operation })}
                      >
                        {operation === "send" ? gt("Send email") : gt("Save in Gmail")}
                      </button>
                    ))}
                  </div>
                )}
                <label className="messenger-field">
                  {gt("To")}
                  <input
                    autoComplete="off"
                    ref={recipient}
                    inputMode="email"
                    autoCapitalize="none"
                    spellCheck={false}
                    maxLength={160}
                    value={envelope.to}
                    onChange={(event) => setEnvelope({ ...envelope, to: event.target.value })}
                    disabled={pending}
                  />
                </label>
                <label className="messenger-field">
                  {gt("Subject")}
                  <input
                    maxLength={160}
                    value={envelope.subject}
                    onChange={(event) => setEnvelope({ ...envelope, subject: event.target.value })}
                    disabled={pending}
                  />
                </label>
              </>
            ) : (
              <button
                type="button"
                disabled={pending}
                className="flex cursor-pointer items-center gap-2.25 text-start text-caption wrap-anywhere"
                onClick={() => showDetails(true)}
              >
                <AppMark app="gmail" size={18} />
                {envelope.to}
                <ChevronDownIcon size={14} />
              </button>
            )}
            <label className="messenger-field">
              {gt("Draft reply")}
              <textarea
                ref={body}
                rows={6}
                maxLength={4000}
                value={text}
                disabled={pending}
                onChange={(event) => setText(event.target.value)}
              />
            </label>
            {stale || error ? (
              <p className="messenger-note" role="alert">
                {error ?? gt("Access changed. Check the account and review again.")}
              </p>
            ) : (
              <p className="messenger-note">
                {sending
                  ? gt("You can review once more before sending.")
                  : gt("You can review once more before saving to Gmail.")}
              </p>
            )}
          </div>
          <div className="messenger-actions">
            <button type="button" disabled={pending} onClick={close}>
              {gt("Cancel")}
            </button>
            <button type="submit" disabled={disabled} className="messenger-solid">
              {editing ? gt("Save draft") : gt("Review email")}
            </button>
          </div>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
