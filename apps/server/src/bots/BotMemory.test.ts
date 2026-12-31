import { assert, it } from "@effect/vitest";
import {
  BotError,
  MAX_BOT_RULES_PER_SCOPE,
  ProjectId,
  type BotNoteMetadata,
} from "@t3tools/contracts";
import { applyNoteChange, eligibleNotes, type NoteChange } from "./BotMemory.ts";

const now = "2026-12-01T15:00:00.000Z";
const tomorrow = "2026-12-02T15:00:00.000Z";
const cue = ProjectId.make("cue");
const save = {
  action: "remember",
  sourceThreadId: null,
  text: "Review the title before export.",
  projectId: cue,
  use: "always",
  aliases: ["final pass"],
  expiresAt: tomorrow,
} as const;

function change(notes: readonly BotNoteMetadata[], action: NoteChange, version: string) {
  const result = applyNoteChange({ notes, change: action, now, version });
  if (result instanceof Error) throw result;
  return result.notes;
}

it("reserves separate standing rule limits per scope through edits and restores", () => {
  let notes: readonly BotNoteMetadata[] = [];
  for (let i = 0; i < MAX_BOT_RULES_PER_SCOPE; i++) {
    notes = change(notes, save, String(i));
  }
  assert.throws(() => change(notes, save, "too-many"), BotError);
  notes = change(notes, { ...save, projectId: null }, "personal");
  notes = change(notes, { ...save, version: "0" }, "edited");
  notes = change(notes, { action: "forget", version: "edited" }, "unused");
  notes = change(notes, save, "replacement");
  assert.throws(() => change(notes, { action: "restore", version: "0" }, "unused"), BotError);
  assert.lengthOf(eligibleNotes(notes, null, Date.parse(now)), 1);
  assert.lengthOf(eligibleNotes(notes, cue, Date.parse(now)), MAX_BOT_RULES_PER_SCOPE + 1);
  assert.isEmpty(eligibleNotes(notes, cue, Date.parse(tomorrow)));
});

it("preserves options from older editors and supports explicitly clearing all of them", () => {
  const original = change([], save, "first");
  const edit = {
    action: "remember",
    sourceThreadId: null,
    text: "Review the date.",
    projectId: cue,
    version: "first",
  } as const;
  const next = change(original, edit, "second");
  assert.deepEqual(next[0], { ...original[0], version: "second" });
  const cleared = change(
    next,
    {
      ...edit,
      version: "second",
      use: "relevant",
      aliases: [],
      expiresAt: null,
    },
    "third",
  );
  assert.isUndefined(cleared[0]?.aliases);
  assert.isUndefined(cleared[0]?.expiresAt);
  assert.equal(cleared[0]?.use, "relevant");
  assert.deepEqual(eligibleNotes(cleared, cue, Date.parse(tomorrow)), [cleared[0]]);
});

it.each([{ expiresAt: now }, { text: "x".repeat(601) }])(
  "refuses an already expired or oversized rule (%#)",
  (overrides) => {
    assert.throws(() => change([], { ...save, ...overrides }, "new"), BotError);
  },
);
