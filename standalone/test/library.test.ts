import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import { Library } from "../src/library.ts";

function fixture(t: NodeTest.TestContext) {
  const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "loopy-library-"));
  t.after(() => NodeFS.rmSync(directory, { recursive: true, force: true }));
  return NodePath.join(directory, "chats.json");
}

const host = { environmentId: "home", grantId: "session" };
const task = {
  title: "Test export",
  projectId: "cue",
  workspace: "worktree" as const,
  message: "Add an export test.",
};

NodeTest.test(
  "a durable pending launch becomes one link after restart, with no private notes in the request",
  (t) => {
    const file = fixture(t);
    const library = new Library(file);
    const bolt = library.bot("bolt");
    library.saveBot({ ...bolt, notes: "personal note" });
    library.message("bolt", "user", "private plan");
    const pending = library.begin("bolt", host, "Cue", task);
    NodeAssert.doesNotMatch(JSON.stringify(pending), /personal note|private plan/);
    NodeAssert.throws(() => library.begin("bolt", host, "Cue", task), /already/);
    const restarted = new Library(file);
    NodeAssert.deepEqual(restarted.data.pending, [pending]);
    const link = restarted.finish(pending, { threadId: "test", projectId: "cue" });
    const after = new Library(file);
    NodeAssert.equal(after.data.pending.length, 0);
    NodeAssert.equal(after.data.links.length, 1);
    NodeAssert.equal(after.link(link.id, host).threadId, "test");
    NodeAssert.throws(() => after.link(link.id, { environmentId: "other" }), /unavailable/);
    NodeAssert.ok(!NodeFS.readFileSync(file, "utf8").includes(task.message));
    NodeAssert.equal(after.data.messages.length, 1);
    NodeAssert.throws(
      () => after.attach("loopy", host, "Cue", { ...task, threadId: "test" }),
      /already linked/,
    );
  },
);

NodeTest.test(
  "a mismatched receipt stays pending, disconnect retains private chats and removes links",
  (t) => {
    const library = new Library(fixture(t));
    library.message("bolt", "user", "keep");
    const entry = library.begin("bolt", host, "Cue", task);
    NodeAssert.throws(() => library.finish(entry, { projectId: "other", threadId: "test" }));
    NodeAssert.equal(library.data.links.length, 0);
    NodeAssert.equal(library.data.pending.length, 1);
    library.disconnect();
    NodeAssert.equal(library.data.pending.length, 0);
    NodeAssert.equal(library.data.messages[0]?.text, "keep");
  },
);

NodeTest.test("a damaged profile is never silently replaced", (t) => {
  const file = fixture(t);
  NodeFS.writeFileSync(file, "bad file");
  NodeAssert.throws(() => new Library(file));
  NodeAssert.equal(NodeFS.readFileSync(file, "utf8"), "bad file");
});

NodeTest.test("when a user links an unconfirmed launch first, recovery keeps one copy", (t) => {
  const library = new Library(fixture(t));
  const request = library.begin("bolt", host, "Cue", task);
  const target = { threadId: "task", projectId: "cue", title: task.title };
  const linked = library.attach("bolt", host, "Cue", target);
  NodeAssert.deepEqual(library.finish(request, target), linked);
  NodeAssert.equal(library.data.links.length, 1);
  NodeAssert.equal(library.data.pending.length, 0);
});

NodeTest.test("model preferences belong to one bot and are cleared on disconnect", (t) => {
  const file = fixture(t);
  const library = new Library(file);
  const preferred = { environmentId: "home", instanceId: "agent", model: "small" };
  library.saveBot({ ...library.bot("bolt"), codingModel: preferred });
  const reopened = new Library(file);
  NodeAssert.deepEqual(reopened.bot("bolt").codingModel, preferred);
  NodeAssert.equal(reopened.bot("loopy").codingModel, undefined);
  reopened.disconnect();
  NodeAssert.equal(reopened.bot("bolt").codingModel, undefined);
});
