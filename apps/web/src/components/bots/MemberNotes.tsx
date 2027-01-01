import { memberMemory } from "@t3tools/client-runtime/bot-memory-review";
import {
  isCodingAgent,
  type BotDocument,
  type BotMemoryChange,
  type Teammate,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { DownloadIcon, PlusIcon, Undo2Icon, XIcon } from "lucide-react";
import { useState } from "react";
import { useNowMinute } from "~/hooks/useNowMinute";
import { saveBlob } from "~/lib/saveBlob";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { MemberNoteDialog } from "./MemberNoteDialog";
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
  const scope =
    team.memberOf === member.membership.leadId ? (coding ? project.selected?.id : null) : undefined;
  const { save, saving, reset, error } = useBotWrite(environmentId);
  const [adding, setAdding] = useState(false);
  const [removed, setRemoved] = useState<string | null>(null);
  const now = Date.parse(useNowMinute() + ":00Z");
  const active = memberMemory(profile, member, scope, now);
  const owner = gt("{lead}’s {name}", { lead, name: member.name });
  const location = project.selected?.title ?? gt("{name}’s team", { name: lead });
  const download = gt("Download saved notes");
  function exportNotes() {
    const notes = memberMemory(profile, member, scope, Date.now());
    if (!notes.length) return;
    const contents =
      [`${owner} · ${location}`, ...notes.map((note) => note.text)].join("\n\n") + "\n";
    saveBlob(new Blob([contents], { type: "text/plain;charset=utf-8" }), "loopy-notes.txt");
  }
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
  }
  return (
    <>
      <h3 className="flex items-center justify-between gap-2">
        <span className="mr-auto">{gt("Memory", { $context: "saved bot notes" })}</span>
        {active.length > 0 && (
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  className="messenger-icon"
                  type="button"
                  aria-label={download}
                  onClick={exportNotes}
                  disabled={saving}
                />
              }
            >
              <DownloadIcon size={14} />
            </TooltipTrigger>
            <TooltipPopup>{download}</TooltipPopup>
          </Tooltip>
        )}
        <button
          type="button"
          className="flex cursor-pointer items-center gap-1 rounded-full px-2.25 py-1.75 text-xs font-normal text-(--chat-sub) hover:bg-(--chat-hover) disabled:opacity-50"
          onClick={() => {
            reset();
            setAdding(true);
          }}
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
              <p className="mt-1.25 truncate text-xs text-(--chat-faint)">{location}</p>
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
      {removed &&
        profile.notes.some(
          (note) =>
            note.projectId === scope && note.version === removed && note.status === "archived",
        ) && (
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
      {error && !adding && (
        <p className="messenger-note" role="alert">
          {error}
        </p>
      )}
      {adding && (
        <MemberNoteDialog
          environmentId={environmentId}
          lead={lead}
          member={member}
          initial=""
          projectId={scope ?? null}
          close={() => setAdding(false)}
        />
      )}
    </>
  );
}
