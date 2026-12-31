import type { ProjectId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useRef, useState } from "react";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import type { TeamChat } from "./chatDock";

export function ProfileNoteDialog({
  name,
  conversation,
  saving,
  error,
  submit,
  close,
}: {
  name: string;
  conversation: TeamChat;
  saving: boolean;
  error: string;
  submit: (note: { text: string; projectId: ProjectId | null }) => void;
  close: () => void;
}) {
  const gt = useGT();
  const input = useRef<HTMLTextAreaElement>(null);
  const { projectId, projectName } = conversation;
  const [personal, setPersonal] = useState(!projectId);
  const [empty, setEmpty] = useState(false);

  function remember() {
    const text = input.current?.value.trim();
    if (!text) return setEmpty(true);
    const selected = personal ? null : projectId;
    if (selected !== undefined) submit({ text, projectId: selected });
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) close();
      }}
    >
      <DialogPopup variant="messenger" initialFocus={input}>
        <DialogTitle>{gt("Add memory")}</DialogTitle>
        <form
          className="messenger-dialog-body"
          onSubmit={(event) => {
            event.preventDefault();
            remember();
          }}
        >
          <fieldset className="messenger-creation min-w-0" disabled={saving}>
            <label className="messenger-field">
              {gt("What should {name} remember?", { name })}
              <textarea
                ref={input}
                maxLength={12000}
                rows={4}
                placeholder={gt("Add a rule or a preference")}
                aria-invalid={empty}
                onChange={() => setEmpty(false)}
              />
            </label>
            {projectId && (
              <div className="messenger-field">
                {gt("Use in")}
                <Select
                  value={personal ? "personal" : "project"}
                  onValueChange={(value) => {
                    if (value) setPersonal(value === "personal");
                  }}
                >
                  <SelectTrigger variant="messenger" size="messenger" aria-label={gt("Use in")}>
                    <SelectValue>
                      {personal ? gt("All chats with this bot") : projectName}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup alignItemWithTrigger={false}>
                    <SelectItem value="project">{projectName}</SelectItem>
                    <SelectItem value="personal">{gt("All chats with this bot")}</SelectItem>
                  </SelectPopup>
                </Select>
              </div>
            )}
            <div className="messenger-note">
              {gt("Saved notes add context. They grant no new permissions.")}
            </div>
            {empty && (
              <p className="text-(--chat-red)" role="alert">
                {gt("Add a note first.")}
              </p>
            )}
            {error && (
              <p className="messenger-note" role="alert">
                {error}
              </p>
            )}
          </fieldset>
          <div className="messenger-actions">
            <button type="button" onClick={close} disabled={saving}>
              {gt("Cancel")}
            </button>
            <button type="submit" className="messenger-solid" disabled={saving}>
              {gt("Save memory")}
            </button>
          </div>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
