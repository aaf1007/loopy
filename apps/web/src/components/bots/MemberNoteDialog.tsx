import {
  isCodingAgent,
  type EnvironmentId,
  type ProjectId,
  type Teammate,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { LockKeyholeIcon } from "lucide-react";
import { useRef, useState } from "react";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { BotAvatar } from "./BotAvatar";
import { useTargetProject } from "./ProjectFields";
import { useBotWrite, useMemberProfile } from "./useBots";

export function MemberNoteDialog({
  environmentId,
  lead,
  member,
  projectId,
  initial,
  close,
}: {
  environmentId: EnvironmentId;
  lead: string;
  member: Teammate;
  projectId: ProjectId | null;
  initial: string;
  close: () => void;
}) {
  const gt = useGT();
  const coding = isCodingAgent(member);
  const owner = gt("{lead}’s {name}", { lead, name: member.name });
  const { profile, error: readError } = useMemberProfile(environmentId, member);
  const { save, saving, error } = useBotWrite(environmentId);
  const project = useTargetProject(environmentId, coding ? projectId : null);
  const scope = coding ? project.selected?.id : null;
  const [draft, setDraft] = useState(initial);
  const [empty, setEmpty] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  async function remember() {
    if (!profile || scope === undefined || saving) return;
    const text = draft.trim();
    if (!text) {
      setEmpty(true);
      input.current?.focus();
      return;
    }
    if (
      profile.notes.some(
        (note) => note.status === "active" && note.projectId === scope && note.text === text,
      )
    )
      return close();
    const result = await save({
      type: "memory",
      id: member.id,
      leadId: member.membership.leadId,
      revision: profile.revision,
      change: { action: "remember", text, projectId: scope, sourceThreadId: null },
    });
    if (result) close();
  }
  return (
    <Dialog
      open
      onOpenChange={(opened) => {
        if (!opened && !saving) close();
      }}
    >
      <DialogPopup variant="messenger" initialFocus={input}>
        <DialogTitle>{gt("Save a note")}</DialogTitle>
        <form
          className="messenger-dialog-body"
          onSubmit={(event) => {
            event.preventDefault();
            void remember();
          }}
        >
          <fieldset className="messenger-creation min-w-0" disabled={saving}>
            <div className="flex items-center gap-2.25">
              <BotAvatar avatar={member} size={30} />
              <div className="min-w-0">
                <div className="truncate font-bold">{owner}</div>
                <p className="messenger-note">{gt("Private team memory")}</p>
              </div>
            </div>
            <label className="messenger-field">
              {gt("Note")}
              <textarea
                ref={input}
                value={draft}
                rows={4}
                maxLength={12000}
                placeholder={gt("What should this teammate remember?")}
                aria-invalid={empty}
                onChange={(event) => {
                  setEmpty(false);
                  setDraft(event.target.value);
                }}
              />
            </label>
            <div className="messenger-note flex items-center gap-2">
              <LockKeyholeIcon className="shrink-0" size={14} />
              {project.selected
                ? gt("Only {owner} in {project} can use this note.", {
                    owner,
                    project: project.selected.title,
                  })
                : coding
                  ? gt("Unavailable project")
                  : gt("Only {owner} can use this note.", { owner })}
            </div>
            {empty && (
              <p role="alert" className="text-caption text-(--chat-red)">
                {gt("Add a note first.")}
              </p>
            )}
            {(error || readError) && (
              <p className="messenger-note" role="alert">
                {error || gt("Bot unavailable")}
              </p>
            )}
          </fieldset>
          <div className="messenger-actions">
            <button type="button" onClick={close} disabled={saving}>
              {gt("Cancel")}
            </button>
            <button
              type="submit"
              className="messenger-solid"
              disabled={!profile || saving || scope === undefined}
            >
              {gt("Save note")}
            </button>
          </div>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
