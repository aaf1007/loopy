import { assert, it } from "@effect/vitest";
import {
  BotError,
  MAX_BOT_RULES_PER_SCOPE,
  MessageId,
  ProjectId,
  ThreadId,
  RunId,
  type BotNote,
  type BotNoteMetadata,
} from "@t3tools/contracts";
import {
  applyNoteChange,
  eligibleNotes,
  memoryCandidates,
  recallNotes,
  type NoteChange,
} from "./BotMemory.ts";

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

const note = (text: string): BotNote => ({
  id: text,
  version: text,
  projectId: cue,
  text,
  status: "active",
  sourceThreadId: null,
  updatedAt: now,
});

it("keeps older aliases and standing rules despite recent personal clutter", () => {
  const unrelated = Array.from({ length: 200 }, (_, n) => ({
    ...note(`Pick up the blue bag in aisle ${n}`),
    projectId: null,
  }));
  const all = [
    ...unrelated,
    note("Use TypeScript."),
    ...unrelated,
    { ...note("Prefer the stable channel."), aliases: ["spot check"] },
    { ...note("Keep replies brief."), use: "always" as const },
  ];
  const query = "Spot-check the TS files.";
  const candidates = memoryCandidates(all, query);
  assert.lengthOf(candidates, 97);
  const matches = recallNotes(all, query);
  assert.deepEqual(
    matches.map((n) => n.reason),
    ["rule", "alias", "keyword"],
  );
  assert.deepEqual(recallNotes(all.toReversed(), query), matches);
  assert.isEmpty(recallNotes(unrelated, "Which city is the capital of Mongolia?"));
  assert.isEmpty(recallNotes(all.slice(0, -1), "spotty checkers"));
});

it("matches identifier fragments, abbreviations and whole phrases without flooding the turn", () => {
  const entries = [note("Look up the workspaceRoot."), note("Use the test database.")];
  assert.equal(recallNotes(entries, "workspace-root?")[0]?.text, entries[0]?.text);
  assert.equal(recallNotes(entries, "Which DB?")[0]?.text, entries[1]?.text);
  assert.lengthOf(recallNotes(Array(120).fill(note("orange")), "orange"), 6);
  const large = note("artwork " + "x".repeat(11_990));
  assert.deepEqual(
    recallNotes([{ ...note("no gifs"), use: "always" }, large], "artwork").map((m) => m.reason),
    ["rule"],
  );
});

it("applies one reviewed replacement with the new source and the existing rule settings", () => {
  const saved = change([], save, "original");
  const sourceThreadId = ThreadId.make("new-source");
  const sourceMessageId = MessageId.make("new-message");
  const suggestion = {
    action: "suggest",
    sourceThreadId,
    sourceMessageId,
    projectId: cue,
    text: "Review only the final export.",
  } as const;
  const pending = change(saved, suggestion, "proposal");
  const replace = {
    action: "remember",
    text: suggestion.text,
    projectId: cue,
    sourceThreadId: null,
    version: "proposal",
    replaceVersion: "original",
  } as const;
  const accepted = change(pending, replace, "approved");
  assert.deepEqual(accepted, [
    { ...saved[0]!, version: "approved", sourceThreadId, sourceMessageId },
    { ...saved[0]!, status: "archived" },
  ]);
  assert.throws(() => change(accepted, replace, "duplicate"), BotError);
  const undo = change(accepted, { action: "restore", version: "original" }, "restored");
  assert.deepEqual(eligibleNotes(undo, cue, Date.parse(now)), saved);
});

it.each(["scope", "not pending", "stale", "archived", "changed scope"])(
  "refuses a replacement without an active match in its scope (%s)",
  (reason) => {
    const saved = change([], { ...save, projectId: reason === "scope" ? null : cue }, "original");
    const current =
      reason === "archived"
        ? change(saved, { action: "forget", version: "original" }, "unused")
        : saved;
    const proposal = change(
      current,
      {
        action: reason === "not pending" ? "remember" : "suggest",
        sourceThreadId: null,
        text: "Update",
        projectId: cue,
      },
      "proposal",
    );
    assert.throws(
      () =>
        change(
          proposal,
          {
            action: "remember",
            text: "Update",
            projectId: reason === "changed scope" ? null : cue,
            sourceThreadId: null,
            version: "proposal",
            replaceVersion: reason === "stale" ? "missing" : "original",
          },
          "new",
        ),
      BotError,
    );
  },
);

it("keeps host evidence in the original project through review, edits, and undo", () => {
  const run = (id: string) => ({
    threadId: ThreadId.make(id),
    runId: RunId.make(id),
    passedAt: now,
    tests: 2,
  });
  const procedure = { runner: "Vitest", evidence: [run("3"), run("2"), run("1")] } as const;
  const pending = change([], { ...save, action: "suggest", procedure }, "pending");
  assert.isEmpty(eligibleNotes(pending, cue, Date.parse(now)));
  assert.isEmpty(change(pending, { action: "dismiss", version: "pending" }, "unused"));
  const accept = { ...save, version: "pending", text: "After editing, check the affected titles." };
  for (const projectId of [null, ProjectId.make("other")])
    assert.throws(() => change(pending, { ...accept, projectId }, "wrong"), BotError);
  const saved = change(pending, accept, "saved");
  assert.deepEqual(eligibleNotes(saved, cue, Date.parse(now))[0]?.procedure, procedure);
  const edited = change(saved, { ...save, version: "saved" }, "edited");
  const restored = change(edited, { action: "restore", version: "saved" }, "unused");
  assert.deepEqual(eligibleNotes(restored, cue, Date.parse(now)), saved);

  const forged = { ...save, procedure };
  assert.isUndefined(change([], forged, "fake")[0]?.procedure);
});
