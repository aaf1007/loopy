import { canDeliver, type GmailAccount } from "@t3tools/client-runtime/bot-jobs";
import type { GmailDelivery } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckCheckIcon, ChevronDownIcon, CircleAlertIcon, ClockIcon } from "lucide-react";
import type { ReactNode } from "react";
import { AppMark } from "./AppMark";

type Content = { delivery: GmailDelivery; text: string };
function EmailBody({ delivery: { envelope }, text }: Content) {
  const gt = useGT();
  return (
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
}

export function GmailReceipt({
  delivery,
  text,
  pending = false,
  children,
}: Content & { pending?: boolean; children?: ReactNode }) {
  const gt = useGT();
  const { state, envelope } = delivery;
  const sending = envelope.operation === "send";
  const body = <EmailBody delivery={delivery} text={text} />;
  if (state === "unknown") {
    const Icon = pending ? ClockIcon : CircleAlertIcon;
    return (
      <div className="team-mail">
        <div className="flex items-center gap-2.25" role="status">
          <Icon className="shrink-0" size={17} />
          <strong>
            {pending
              ? sending
                ? gt("Sending…")
                : gt("Saving…")
              : gt("No confirmation. Check Gmail before trying again.")}
          </strong>
        </div>
        {body}
        {children}
      </div>
    );
  }
  if (state === "confirmed") {
    return (
      <details className="group max-w-full">
        <summary
          className="flex cursor-pointer items-center gap-1.75 text-caption font-medium"
          aria-live="polite"
        >
          <CheckCheckIcon size={15} className="text-(--chat-green)" />
          {sending ? gt("Email sent.") : gt("Draft saved in Gmail.")}
          <ChevronDownIcon className="text-(--chat-sub) group-open:rotate-180" size={13} />
        </summary>
        <div className="mt-2 w-115 max-w-full space-y-2">
          {body}
          {children}
        </div>
      </details>
    );
  }
  return null;
}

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
  if (state !== "review") return <GmailReceipt delivery={delivery} text={text} pending={pending} />;
  return (
    <div className="team-mail">
      <div className="flex items-center gap-2.25">
        <AppMark app="gmail" size={19} />
        <strong>{sending ? gt("Send this reply?") : gt("Save this draft in Gmail?")}</strong>
      </div>
      <EmailBody delivery={delivery} text={text} />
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
