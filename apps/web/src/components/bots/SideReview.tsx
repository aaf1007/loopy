import type { AssignmentChat, EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ArrowRightIcon } from "lucide-react";
import { useRef, useState } from "react";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { BotAvatar, BotBadge } from "./BotAvatar";

export function SideReview({
  environmentId,
  target,
  lead,
  name,
  destination,
  selection,
  close,
}: {
  environmentId: EnvironmentId;
  target: AssignmentChat;
  lead: string;
  name: string;
  destination: string;
  selection: { id: string; text: string };
  close: () => void;
}) {
  const gt = useGT();
  const input = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(selection.text);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const share = useAtomCommand(serverEnvironment.botsSideShare, { reportFailure: false });
  const approved = text.trim();
  const valid = approved.length > 0 && approved.length <= 2200;
  const { member } = target.assignment;
  async function submit() {
    if (pending || !valid) return;
    setFailed(false);
    setPending(true);
    const result = await share({
      environmentId,
      input: { target, id: selection.id, text: approved },
    });
    if (result._tag === "Success") return close();
    setPending(false);
    setFailed(true);
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) close();
      }}
    >
      <DialogPopup variant="messenger" initialFocus={input}>
        <DialogTitle>{gt("Share with {name}", { name: lead })}</DialogTitle>
        <form
          className="messenger-dialog-body"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <fieldset className="messenger-creation min-w-0" disabled={pending}>
            <div className="flex items-center gap-2.25">
              {member ? (
                <BotBadge environmentId={environmentId} id={member.id} size={26} />
              ) : (
                <BotAvatar avatar="Sunny" size={26} />
              )}
              <span className="truncate" dir="auto">
                {name}
              </span>
              <ArrowRightIcon size={15} className="shrink-0" />
              <BotBadge environmentId={environmentId} id={target.assignment.lead.id} size={26} />
              <span className="truncate" dir="auto">
                {lead}
              </span>
            </div>
            <label className="messenger-field">
              {gt("Message")}
              <textarea
                ref={input}
                rows={5}
                value={text}
                onChange={(event) => {
                  setText(event.target.value);
                  setFailed(false);
                }}
                aria-invalid={approved.length > 2200}
              />
            </label>
            {approved.length > 2200 && (
              <p className="messenger-note" role="alert">
                {approved.length} / 2200
              </p>
            )}
            <p className="messenger-note">
              {gt(
                "Only this message goes to {chat}. Sharing it won’t restart work or change the assignment.",
                { chat: destination },
              )}
            </p>
            {failed && (
              <p className="messenger-note" role="alert">
                {gt("Could not share message.")}
              </p>
            )}
          </fieldset>
          <div className="messenger-actions">
            <button type="button" onClick={close} disabled={pending}>
              {gt("Cancel")}
            </button>
            <button className="messenger-solid" disabled={!valid || pending} type="submit">
              {gt("Share message")}
            </button>
          </div>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
