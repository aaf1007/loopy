import type { BotDocument, BotMemoryChange } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { NotebookPenIcon, PlusIcon, Trash2Icon, Undo2Icon } from "lucide-react";
import { receiptNote } from "./receiptNote";
import { ProfileEmpty } from "./ProfileEmpty";
import type { TeamChat } from "./chatDock";

export function ProfileMemory({
  conversation,
  now,
  profile,
  saving,
  add,
  review,
  change,
}: {
  conversation: TeamChat;
  now: number;
  profile: BotDocument;
  saving: boolean;
  add: () => void;
  review: () => void;
  change: (change: BotMemoryChange) => void;
}) {
  const gt = useGT();
  const { projectId, projectName } = conversation;
  const { name } = profile;
  const notes = profile.notes.filter((note) => !note.projectId || note.projectId === projectId);
  const active = notes.filter((note) => note.status === "active");
  const pending = notes.some((note) => note.status === "suggested");
  const lastRemoval = receiptNote(profile.notes, conversation.removedNote ?? null, projectId);
  const undo = lastRemoval?.status === "archived" ? lastRemoval : null;
  return (
    <>
      <p className="messenger-note">
        {projectName
          ? gt("Personal notes follow {name}. Project notes stay with {project}.", {
              name,
              project: projectName,
            })
          : gt("Only {name} can use these notes. You can remove them at any time.", { name })}
      </p>
      {pending && (
        <button type="button" className="profile-action" onClick={review}>
          {gt("Memory suggestions")}
        </button>
      )}
      {Array.from(new Set(active.map((note) => note.projectId)), (scope) => (
        <div key={scope ?? ""}>
          <h3>{scope ? projectName : gt("All chats with {name}", { name })}</h3>
          <div className="profile-card">
            {active
              .filter((note) => note.projectId === scope)
              .map((note) => (
                <div className="flex items-start gap-1 px-2.25 py-2" key={note.version}>
                  <button
                    type="button"
                    className="min-w-0 flex-1 cursor-pointer text-start"
                    onClick={review}
                  >
                    <span
                      className="block max-h-48 overflow-y-auto text-caption leading-snug wrap-anywhere whitespace-pre-wrap"
                      dir="auto"
                    >
                      {note.text}
                    </span>
                    <span className="mt-1.5 block text-xs text-(--chat-sub)">
                      {note.expiresAt && Date.parse(note.expiresAt) <= now
                        ? gt("Expired")
                        : note.use === "always"
                          ? gt("Standing rule")
                          : gt("Saved by you")}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="messenger-icon memory-remove"
                    disabled={saving}
                    aria-label={gt("Remove note")}
                    onClick={() => change({ action: "forget", version: note.version })}
                  >
                    <Trash2Icon size={16} />
                  </button>
                </div>
              ))}
          </div>
        </div>
      ))}
      {!active.length && (
        <ProfileEmpty
          icon={NotebookPenIcon}
          title={gt("Nothing saved yet")}
          description={gt("Add a preference or a rule you want to keep.")}
        />
      )}
      {undo && (
        <button
          type="button"
          className="flex items-center justify-center gap-1.75 text-caption text-(--chat-sub) enabled:cursor-pointer enabled:hover:text-(--chat-ink)"
          disabled={saving}
          onClick={() => change({ action: "restore", version: undo.version })}
        >
          <Undo2Icon size={15} />
          {gt("Undo removal")}
        </button>
      )}
      <button type="button" className="profile-action" onClick={add} disabled={saving}>
        <PlusIcon size={16} />
        {gt("Add memory")}
      </button>
      {!pending &&
        (projectId || notes.some((note) => note.status === "archived" && note !== undo)) && (
          <button type="button" onClick={review} className="profile-action">
            {gt("Saved notes")}
          </button>
        )}
    </>
  );
}
