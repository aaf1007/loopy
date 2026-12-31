import type { BotNote, ProjectId } from "@t3tools/contracts";

export function receiptNote(
  notes: readonly BotNote[],
  version: string | null,
  projectId: ProjectId | undefined,
) {
  if (!version) return null;
  const note = notes.find((entry) => entry.version === version);
  if (!note || (note.projectId && note.projectId !== projectId)) return null;
  if (note.status === "active") return note;
  // Replacements and removals both archive the old text. Only undo a removal of the latest version.
  if (note.status !== "archived" || notes.find((entry) => entry.id === note.id) !== note)
    return null;
  return notes.some((entry) => entry.id === note.id && entry.status === "active") ? null : note;
}
