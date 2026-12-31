import { canDeliver, type GmailAccount } from "@t3tools/client-runtime/bot-jobs";
import type { GmailDelivery } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckCheckIcon, CircleAlertIcon, ClockIcon } from "lucide-react";
import { AppMark } from "./AppMark";

export function GmailCard({
  delivery,
  text,
  account,
  pending,
  confirm,
  edit,
  discard,
  check,
}: {
  delivery: GmailDelivery;
  text: string;
  account: GmailAccount | null;
  pending: boolean;
  confirm: () => void;
  edit: () => void;
  discard: () => void;
  check: (() => void) | undefined;
}) {
  const gt = useGT();
  const { envelope, state } = delivery;
  const sending = envelope.operation === "send";
  const valid = canDeliver(account, envelope);
  const body = (
    <div className="team-mail-body">
      <div>
        <span>{gt("From")}</span>
        <span dir="ltr">{envelope.from}</span>
      </div>
      <div>
        <span>{gt("To")}</span>
        <span dir="ltr">{envelope.to}</span>
      </div>
      <div>
        <span>{gt("Subject")}</span>
        <span dir="auto">{envelope.subject}</span>
      </div>
      <p dir="auto">{text}</p>
    </div>
  );
  if (state !== "review") {
    const confirmed = state === "confirmed";
    const Icon = confirmed ? CheckCheckIcon : pending ? ClockIcon : CircleAlertIcon;
    return (
      <details className="max-w-full">
        <summary className="team-discarded cursor-pointer" aria-live="polite">
          <Icon size={15} />
          {confirmed
            ? sending
              ? gt("Email sent.")
              : gt("Draft saved in Gmail.")
            : pending
              ? sending
                ? gt("Sending…")
                : gt("Saving…")
              : gt("No confirmation. Check Gmail before trying again.")}
        </summary>
        <div className="mt-2 w-115 max-w-full">{body}</div>
      </details>
    );
  }
  return (
    <div className="team-mail">
      <div className="flex items-center gap-2.25">
        <AppMark app="gmail" size={19} />
        <strong>{sending ? gt("Send this reply?") : gt("Save this draft in Gmail?")}</strong>
      </div>
      {body}
      {!valid && (
        <p className="messenger-note" role="status">
          {gt("Access changed. Check the account and review again.")}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2.25">
        <button type="button" className="team-pill quiet" disabled={pending} onClick={discard}>
          {sending ? gt("Don’t send") : gt("Discard")}
        </button>
        <button type="button" className="team-pill" disabled={pending} onClick={edit}>
          {gt("Edit")}
        </button>
        {valid ? (
          <button type="button" className="messenger-solid" disabled={pending} onClick={confirm}>
            {sending ? gt("Send email") : gt("Save in Gmail")}
          </button>
        ) : (
          <button
            type="button"
            className="messenger-solid"
            disabled={pending || !check}
            onClick={check}
          >
            {gt("Check access")}
          </button>
        )}
      </div>
    </div>
  );
}
