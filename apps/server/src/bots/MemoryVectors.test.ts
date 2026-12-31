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
