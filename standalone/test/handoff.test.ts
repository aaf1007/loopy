import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";
import { suggestHandoff } from "../src/handoff.ts";
import type { Project } from "../src/t3/thread.ts";

const project = (id: string, title: string, flags: Partial<Project> = {}): Project => ({
  id,
  title,
  workspaceRoot: "/workspace",
  ...flags,
});

const projects = [project("cue", "Cue"), project("t3", "T3")];

NodeTest.test("suggests clear implementation and verification requests", () => {
  for (const text of [
    "Hidden captions still show up in Cue exports. Can you fix that and add a test?",
    "Can you fix the export bug in Cue and add a regression test?",
    "Implement dark mode in the settings screen",
    "Run the tests for Cue",
    "Ask T3 to check the build",
  ]) {
    NodeAssert.ok(suggestHandoff(text, projects), text);
  }
  NodeAssert.equal(suggestHandoff("Run the tests for Cue", projects)?.projectId, "cue");
  NodeAssert.equal(suggestHandoff("Ask T3 to check the build", projects)?.projectId, undefined);
  NodeAssert.equal(
    suggestHandoff("Ask T3 to fix the export bug in Cue", projects)?.projectId,
    "cue",
  );
});

NodeTest.test("keeps chat, planning, explanations, and non-coding edits in chat", () => {
  for (const text of [
    "What should I study for my test?",
    "Fix the grammar in my email",
    "How do I fix a bug?",
    "Don’t run any tests, just explain",
    "We should probably improve Cue exports someday",
    "Build a grocery list for my dinner",
    "Write a practice test for tomorrow's math class",
    "I ran a test. Can you build a study schedule?",
    "Create five captions for my last Instagram post",
    "Don't fix that bug yet, what caused it?",
    "Can you explain how to write a test?",
    "Can you help me plan a feature?",
    "I have a hard test tomorrow. Can you help me study?",
  ])
    NodeAssert.equal(suggestHandoff(text, projects), undefined, text);
});

NodeTest.test("requires a unique active project title and avoids partial title matches", () => {
  NodeAssert.equal(
    suggestHandoff("Fix the export bug in Cue and add a test", [
      project("cue-1", "Cue"),
      project("cue-2", "Cue"),
    ])?.projectId,
    undefined,
  );
  NodeAssert.equal(
    suggestHandoff("Run the tests for Cue", [project("cue-long", "Cue Studio")])?.projectId,
    undefined,
  );
  NodeAssert.equal(
    suggestHandoff("Run the tests for Cue", [project("old", "Cue", { archivedAt: "now" })])
      ?.projectId,
    undefined,
  );
  NodeAssert.equal(
    suggestHandoff("Run the tests for Cue", [project("gone", "Cue", { deletedAt: "now" })])
      ?.projectId,
    undefined,
  );
});

NodeTest.test("does not add context to the proposed message", () => {
  const text = "Can you fix the export bug in Cue and add a regression test?";
  NodeAssert.equal(suggestHandoff(text, projects)?.message, text);
});

NodeTest.test(
  "a request for a new T3 thread offers only its self-contained task for review",
  () => {
    const task = "Check the Cue export and add a regression test.";
    for (const text of [
      "Start a T3 thread to " + task,
      "Please open a new T3 thread for " + task,
      "Can you make a thread in T3? " + task,
      "Create a new T3 Code task\n" + task,
    ]) {
      NodeAssert.deepEqual(
        suggestHandoff(text, projects),
        {
          title: "Check the Cue export and add a regression test",
          message: task,
          projectId: "cue",
        },
        text,
      );
    }
    NodeAssert.ok(suggestHandoff("I want to work on a coding test in T3", projects));
    NodeAssert.ok(suggestHandoff("Let's work on the export bug in Cue", projects));
    NodeAssert.equal(
      suggestHandoff("Start a T3 thread for .gitignore cleanup", projects)?.message,
      ".gitignore cleanup",
    );
  },
);

NodeTest.test("questions about existing threads never suggest a fresh run", () => {
  for (const text of [
    "Open the T3 thread for the Cue export bug.",
    "Should we start a T3 thread about Cue?",
    "Can you find a thread in T3?",
    "Make a thread in T3.",
    "Start a T3 thread for that.",
    "Don't start a T3 task for this.",
    "I want to work on my practice test tomorrow.",
    "Let's work on a presentation about Cue.",
  ])
    NodeAssert.equal(suggestHandoff(text, projects), undefined, text);
});
