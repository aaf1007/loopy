import { ProjectId, type BotNote } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { receiptNote } from "./receiptNote";

const project = ProjectId.make("Cue");
const note: BotNote = {
  id: "saved",
  version: "original",
  projectId: project,
  sourceThreadId: null,
  status: "archived",
  updatedAt: "2026-12-15T00:00:00Z",
  text: "Keep Fridays free.",
};
const active: BotNote = { ...note, status: "active" };
const revised: BotNote = { ...active, version: "revised", projectId: null };

it("acts on the saved version even with identical note text", () => {
  const other = { ...active, id: "other", version: "another" };
  expect(receiptNote([other, active], note.version, project)).toBe(active);
  expect(receiptNote([other, note], note.version, project)).toBe(note);
});

it.each([
  [revised, note],
  [note, revised],
  [{ ...revised, status: "archived" as const }, note],
  [{ ...note, status: "suggested" as const }],
])("never offers to restore a replacement or a suggestion", (...notes: BotNote[]) => {
  expect(receiptNote(notes, note.version, project)).toBeNull();
});

it("does not expose a project receipt in Home or another project", () => {
  expect(receiptNote([active], note.version, undefined)).toBeNull();
  expect(receiptNote([active], note.version, ProjectId.make("Other"))).toBeNull();
});
