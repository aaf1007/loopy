import {
  isCodingAgent,
  type BotDocument,
  type BotMemoryChange,
  type Teammate,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { LockKeyholeIcon, PlusIcon, Undo2Icon, XIcon } from "lucide-react";
import { useRef, useState } from "react";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { BotAvatar } from "./BotAvatar";
import type { BotPanel } from "./botPanel";
import { TargetProject, useTargetProject } from "./ProjectFields";
import { useBotWrite } from "./useBots";

export function MemberNotes({
  lead,
  member,
  profile,
  team,
}: {
  lead: string;
  member: Teammate;
  profile: BotDocument;
  team: BotPanel;
}) {
  const gt = useGT();
  const { environmentId } = team;
  const coding = isCodingAgent(member);
  const project = useTargetProject(environmentId, coding ? (team.projectId ?? null) : null);
  const scope = coding ? project.selected?.id : null;
  const { save, saving, reset, error } = useBotWrite(environmentId);
  const [draft, setDraft] = useState<string | null>(null);
  const [removed, setRemoved] = useState<string | null>(null);
  const [empty, setEmpty] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const notes = profile.notes.filter((note) => note.projectId === scope);
  const active = notes.filter((note) => note.status === "active");
  const owner = gt("{lead}’s {name}", { lead, name: member.name });
  async function apply(change: BotMemoryChange) {
    const result = await save({
      type: "memory",
      id: member.id,
      leadId: member.membership.leadId,
      revision: profile.revision,
      change,
    });
    if (!result) return;
    setRemoved(change.action === "forget" ? change.version : null);
    setDraft(null);
  }
  function edit(value: string | null) {
    if (saving) return;
    setEmpty(false);
    reset();
    setDraft(value);
  }
  return (
    <>
      <h3 className="flex items-center justify-between gap-2">
        {gt("Memory", { $context: "saved bot notes" })}
        <button
          type="button"
          className="flex cursor-pointer items-center gap-1 rounded-full px-2.25 py-1.75 text-xs font-normal text-(--chat-sub) hover:bg-(--chat-hover) disabled:opacity-50"
          onClick={() => edit("")}
          disabled={scope === undefined || saving}
        >
          <PlusIcon size={13} />
          {gt("Add note")}
        </button>
      </h3>
      {coding && !team.projectId && <TargetProject {...project} messenger />}
      <div className="space-y-1.5 py-1.25">
        {active.map((note) => (
          <div
            className="flex items-start gap-1.5 rounded-xl bg-(--chat-tile) p-2.5 text-caption leading-snug"
            key={note.version}
          >
            <div className="min-w-0 flex-1 wrap-anywhere">
              <p className="max-h-48 overflow-auto whitespace-pre-wrap" dir="auto">
                {note.text}
              </p>
              <p className="mt-1.25 truncate text-xs text-(--chat-faint)">
                {project.selected?.title ?? gt("{name}’s team", { name: lead })}
              </p>
            </div>
            <button
              type="button"
              className="cursor-pointer rounded-full p-1 text-(--chat-sub) hover:bg-(--chat-press)"
              disabled={saving}
              aria-label={gt("Remove note")}
              onClick={() => void apply({ action: "forget", version: note.version })}
            >
              <XIcon size={14} />
            </button>
          </div>
        ))}
        {!active.length && scope !== undefined && (
          <p className="messenger-note">{gt("No saved notes yet.")}</p>
        )}
      </div>
      {removed && notes.some((note) => note.version === removed && note.status === "archived") && (
        <button
          className="add-person"
          type="button"
          disabled={saving}
          onClick={() => void apply({ action: "restore", version: removed })}
        >
          <Undo2Icon size={13} />
          {gt("Undo removal")}
        </button>
      )}
      <p className="mt-1.5 text-xs leading-snug text-(--chat-faint)">
        {gt("{owner} keeps these notes. Other teams can’t read them.", { owner })}
      </p>
      {error && draft === null && (
        <p className="messenger-note" role="alert">
          {error}
        </p>
      )}
      {draft !== null && (
        <Dialog
          open
          onOpenChange={(opened) => {
            if (!opened) edit(null);
          }}
        >
          <DialogPopup variant="messenger" initialFocus={input}>
            <DialogTitle>{gt("Save a note")}</DialogTitle>
            <form
              className="messenger-dialog-body"
              onSubmit={(event) => {
                event.preventDefault();
                if (scope === undefined) return;
                if (!draft.trim()) {
                  setEmpty(true);
                  input.current?.focus();
                  return;
                }
                if (active.some((note) => note.text === draft.trim())) return edit(null);
                void apply({
                  action: "remember",
                  text: draft.trim(),
                  projectId: scope,
                  sourceThreadId: null,
                });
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
                {error && (
                  <p className="messenger-note" role="alert">
                    {error}
                  </p>
                )}
              </fieldset>
              <div className="messenger-actions">
                <button type="button" onClick={() => edit(null)} disabled={saving}>
                  {gt("Cancel")}
                </button>
                <button
                  type="submit"
                  className="messenger-solid"
                  disabled={saving || scope === undefined}
                >
                  {gt("Save note")}
                </button>
              </div>
            </form>
          </DialogPopup>
        </Dialog>
      )}
    </>
  );
}
