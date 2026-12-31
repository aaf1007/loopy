import { assert, it } from "@effect/vitest";
import type { BotNote } from "@t3tools/contracts";
import { recallNotes } from "./BotMemory.ts";
import { memorySearch } from "./MemoryVectors.ts";

const search = memorySearch({
  tokens: ["chat", "##ter", "talk", "pond", "lake"],
  width: 2,
  weights: new Float32Array([1, 0, 1, 0, 0.98, 0.02, 0, 1, 0.05, 0.95]),
});
const note = (text: string): BotNote => ({
  id: text,
  text,
  version: text,
  projectId: null,
  sourceThreadId: null,
  status: "active",
  updatedAt: "2026-12-01T00:00:00Z",
});

it("falls back to one related note without matching unknown fragments or unrelated topics", () => {
  const notes = [note("A pond"), note("Chatter"), note("More chatter")];
  const results = recallNotes(notes, "Talk", [], search);
  assert.lengthOf(results, 1);
  assert.equal(results[0]?.reason, "semantic");
  assert.equal(results[0]?.text, "Chatter");
  assert.isEmpty(recallNotes(notes, "unseen", [], search));
  assert.isEmpty(recallNotes(notes.slice(1), "Lake", [], search));
  assert.isEmpty(recallNotes(notes, "chatty", [], search));
  assert.isEmpty(recallNotes(notes, "Talk"));
});

it("skips vectors on direct matches and never re-ranks standing instructions", () => {
  const results = recallNotes(
    [{ ...note("Chat"), use: "always" }, note("Pond")],
    "pond",
    [],
    () => {
      throw new Error("Unexpected search");
    },
  );
  assert.deepEqual(
    results.map((note) => note.reason),
    ["rule", "keyword"],
  );
});

it("checks ambiguous one-word matches against the whole request before including unrelated text", () => {
  const notes = [note("Film camera manual"), note("Movie captions")];
  const matches = recallNotes(
    notes,
    "Film subtitles",
    [],
    () => (text) => (text.includes("captions") ? 0.65 : 0),
  );
  assert.deepEqual(
    matches.map((item) => [item.text, item.reason]),
    [["Movie captions", "semantic"]],
  );
  assert.equal(recallNotes(notes, "Film subtitles")[0]?.text, "Film camera manual");
  assert.isEmpty(recallNotes(notes, "Film prizes", [], () => () => 0));
  const lexical = recallNotes(
    notes,
    "Film awards",
    [],
    () => (text) => (text.includes("manual") ? 0.7 : 0),
  );
  assert.equal(lexical[0]?.reason, "keyword");
});

it("does not let a weak match reuse the same word to support itself", () => {
  const search = memorySearch({
    tokens: ["balance", "money", "account", "beam", "date", "bank", "funds"],
    width: 4,
    weights: new Float32Array([
      1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0.8, 0.2, 0, 0, 0.85, 0.15, 0,
    ]),
  });
  const sports = note("Balance beam date");
  assert.isEmpty(recallNotes([sports], "Balance money", [], search));
  const matches = recallNotes([sports, note("Balance account funds")], "Balance money", [], search);
  assert.deepEqual(
    matches.map((item) => item.text),
    ["Balance account funds"],
  );
});

it("keeps explicit aliases, short lookups and strong word matches deterministic", () => {
  const entries = [
    note("Use a separate test database"),
    { ...note("Weekly letter"), aliases: ["Friday roundup"] },
  ];
  for (const query of ["login documentation", "Friday roundup first", "test database", "DB"]) {
    const matches = recallNotes(
      query.startsWith("login") ? [note("Authentication guide")] : entries,
      query,
      [],
      () => {
        throw new Error("Strong match should not load vectors");
      },
    );
    assert.lengthOf(matches, 1);
  }
});
