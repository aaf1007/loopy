import { expect, it } from "vite-plus/test";
import { ProjectId, type BotNote } from "@t3tools/contracts";
import { memberMemory, possibleConflict } from "./botMemoryReview.ts";

const updatedAt = "2026-12-28T01:02:00Z";
const now = Date.parse(updatedAt);
function note(text: string, status: BotNote["status"]): BotNote {
  return {
    id: status,
    version: status,
    text,
    status,
    projectId: null,
    sourceThreadId: null,
    updatedAt,
  };
}

it.each([
  ["Ticket prefix: APP", "The ticket prefix is CUE."],
  ["Reminder time is 9 AM.", "Reminder time is 8 AM."],
  ["Always include receipts.", "Never include receipts."],
  ["I prefer short answers.", "I prefer detailed answers."],
  ["Use 3 bullet points.", "Use 5 bullet points."],
  ["时区：上海", "时区：温哥华"],
])("compares %s with a different value", (text, replacement) => {
  const old = note(text, "active");
  expect(possibleConflict(note(replacement, "suggested"), [old], now)).toBe(old);
});

it.each([
  { status: "archived" as const },
  { status: "suggested" as const },
  { projectId: ProjectId.make("other") },
  { expiresAt: updatedAt },
  { text: "Ticket prefix: APP." },
  { text: "Calendar prefix: WEB" },
  { text: "I use APP in a different setting." },
])("ignores unrelated or inactive entries %#", (override) => {
  const old = { ...note("Ticket prefix: WEB", "active"), ...override };
  expect(possibleConflict(note("Ticket prefix: APP", "suggested"), [old], now)).toBeUndefined();
});

it("shows just this lead’s current, unexpired teammate notes in the selected scope", () => {
  const cue = ProjectId.make("cue");
  const member = {
    id: "scout",
    enabled: true,
    revision: 5,
    kind: "coding" as const,
    membership: { leadId: "bolt", role: "Test" },
  };
  const saved = { ...note("Check the captions", "active"), projectId: cue };
  const profile = {
    ...member,
    notes: [
      saved,
      { ...saved, status: "archived" as const },
      { ...saved, status: "suggested" as const },
      { ...saved, expiresAt: updatedAt },
      { ...saved, projectId: ProjectId.make("elsewhere") },
      note("Personal", "active"),
    ],
  };
  expect(memberMemory(profile, member, cue, now)).toEqual([saved]);
  for (const change of [
    { id: "other-scout" },
    { revision: 4 },
    { membership: { ...member.membership, leadId: "loopy" } },
    { enabled: false },
    { kind: "bot" as const },
  ]) {
    expect(memberMemory({ ...profile, ...change }, member, cue, now)).toEqual([]);
    expect(memberMemory(profile, { ...member, ...change }, cue, now)).toEqual([]);
  }
  expect(memberMemory(profile, member, null, now)).toEqual([]);
  expect(memberMemory(profile, member, undefined, now)).toEqual([]);
  const personal = { ...profile, kind: "bot" as const };
  expect(memberMemory(personal, personal, null, now)).toEqual([note("Personal", "active")]);
  expect(memberMemory(personal, personal, cue, now)).toEqual([]);
});
