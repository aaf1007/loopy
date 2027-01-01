import { assert, it } from "@effect/vitest";
import { CheckpointId, RunId } from "@t3tools/contracts";
import { assignmentReview, changedFiles } from "./AssignmentSnapshot.ts";

const change = (files: string[], base = "a") => ({
  runId: RunId.make("worker"),
  checkpointId: CheckpointId.make("saved"),
  sourceRevision: base.repeat(40),
  revision: "c".repeat(40),
  files,
});

it("warns about shared files only between separate snapshots and keeps revision checks explicit", () => {
  assert.equal(assignmentReview([]), "");
  const a = change(["src/captions.mjs", "src/captions.mjs"]);
  const b = change(["tests/captions.test.mjs"]);
  assert.notInclude(assignmentReview([a, b]), "overlap");
  assert.include(assignmentReview([a, b]), "combined");
  const both = assignmentReview([a, change(["src/captions.mjs"], "b")]);
  assert.include(both, "overlap");
  assert.include(both, "different base");
  assert.include(both, "src/captions.mjs");
  assert.notInclude(both, "tests/captions.test.mjs");
});
it("bounds file hints and leaves absolute, parent and multiline paths out", () => {
  const hidden = [
    "",
    "../hidden",
    "a/../secret",
    "D:\\\\private",
    "/etc/hosts",
    "\\file",
    "one\ntwo",
    "x".repeat(200),
  ];
  const names = Array.from({ length: 20 }, (_, i) => "test" + i + ".ts");
  const paths = [...hidden, "a b.ts", "a b.ts", ...names].map((path) => ({ path }));
  assert.deepEqual(changedFiles(paths), ["a b.ts", ...names.slice(0, 7)]);
});
