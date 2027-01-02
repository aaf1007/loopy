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

NodeTest.test("opening an older profile leaves its main chat intact for the previous app", (t) => {
  const original = fixture(t);
  const file = original + ".v2";
  const legacy = new Library(original);
  legacy.message("loopy", "user", "old message");
  const previous = { ...legacy.data, chats: undefined };
  NodeFS.writeFileSync(original, JSON.stringify(previous));
  const library = new Library(file, original);
  NodeAssert.deepEqual(library.data.chats, []);
  const chat = library.newChat("loopy");
  library.message("loopy", "user", "Caption  export\nnotes", { chatId: chat.id });
  library.newChat("bolt");
  const reopened = new Library(file, original);
  NodeAssert.equal(
    reopened.data.chats.find((item) => item.id === chat.id)?.title,
    "Caption export notes",
  );
  NodeAssert.equal(reopened.data.messages[0]?.chatId, undefined);
  NodeAssert.equal(reopened.data.messages[1]?.chatId, chat.id);
  NodeAssert.equal(NodeFS.readFileSync(original, "utf8"), JSON.stringify(previous));
  NodeAssert.throws(() => reopened.openChat("bolt", chat.id));
  NodeAssert.throws(() => reopened.message("bolt", "user", "wrong owner", { chatId: chat.id }));
  reopened.clear("loopy", chat.id);
  NodeAssert.deepEqual(
    reopened.data.messages.map((item) => item.text),
    ["old message"],
  );
});

NodeTest.test("a task follows its originating conversation through a switch and recovery", (t) => {
  const file = fixture(t);
  const library = new Library(file);
  const original = library.newChat("bolt");
  const launch = library.begin("bolt", host, "Cue", task, original.id);
  NodeAssert.throws(() => library.deleteChat("bolt", original.id), /pending/);
  const other = library.newChat("bolt");
  library.renameChat("bolt", other.id, "Another topic");
  const reopened = new Library(file);
  const link = reopened.finish(launch, { threadId: "test", projectId: "cue" });
  NodeAssert.equal(link.chatId, original.id);
  NodeAssert.equal(reopened.data.chats.find((item) => item.selected)?.id, other.id);
  reopened.deleteChat("bolt", original.id);
  NodeAssert.equal(reopened.link(link.id, host).chatId, undefined);
  NodeAssert.equal(reopened.data.chats[0]?.title, "Another topic");
  reopened.deleteBot("bolt");
  NodeAssert.deepEqual(reopened.data.chats, []);
});

NodeTest.test(
  "a reviewed suggestion can only start once, even with edits or a late receipt",
  (t) => {
    const file = fixture(t);
    const library = new Library(file);
    library.message("bolt", "assistant", "Review", { proposal: task });
    const id = library.data.messages[0]!.id;
    NodeAssert.throws(() => library.begin("loopy", host, "Cue", task, undefined, id));
    const first = library.begin("bolt", host, "Cue", task, undefined, id);
    const retry = () =>
      new Library(file).begin("bolt", host, "Cue", { ...task, message: "edited" }, undefined, id);
    NodeAssert.throws(retry, /pending/);
    NodeAssert.throws(() => library.dismissProposal("bolt", undefined, id), /pending/);
    library.forgetPending(first.id);
    const restarted = new Library(file);
    const pending = restarted.begin("bolt", host, "Cue", task, undefined, id);
    restarted.finish(pending, { projectId: "cue", threadId: "real" });
    NodeAssert.equal(restarted.data.messages.length, 0);
    NodeAssert.throws(retry, /no longer/);
  },
);

NodeTest.test(
  "background work marks only its source chat unread and does not replay after restart",
  (t) => {
    const file = fixture(t);
    const library = new Library(file);
    const chat = library.newChat("bolt");
    const link = library.attach("bolt", host, "Cue", { ...task, threadId: "t" }, chat.id);
    library.openChat("bolt");
    NodeAssert.equal(library.deliver(link.id, "question 1", true)?.id, link.id);
    NodeAssert.equal(library.link(link.id, host).delivery?.unread, true);
    library.choose("loopy", null);
    const restored = new Library(file);
    NodeAssert.equal(restored.deliver(link.id, "question 1", true), undefined);
    NodeAssert.equal(restored.data.selectedBot, "loopy");
    restored.openChat("bolt");
    NodeAssert.equal(restored.link(link.id, host).delivery?.unread, true);
    restored.openChat("bolt", chat.id);
    NodeAssert.equal(restored.link(link.id, host).delivery?.unread, false);
    NodeAssert.equal(restored.deliver(link.id, "completed 1", true), undefined);
    NodeAssert.equal(restored.deliver(link.id, "completed 2", false)?.id, link.id);
    restored.markVisible();
    NodeAssert.equal(restored.link(link.id, host).delivery?.unread, false);
    NodeAssert.equal(new Library(file).deliver(link.id, "completed 2", true), undefined);
  },
);

NodeTest.test("reading a different chat’s T3 thread marks only that thread seen", (t) => {
  const store = new Library(fixture(t));
  const chat = store.newChat("loopy");
  const one = store.attach("loopy", host, "Cue", { ...task, threadId: "one" }, chat.id);
  const two = store.attach("loopy", host, "Cue", { ...task, threadId: "two" }, chat.id);
  store.openChat("loopy");
  store.deliver(one.id, "reply", true);
  store.deliver(two.id, "question", true);
  store.choose("loopy", one.id);
  NodeAssert.equal(store.link(one.id, host).delivery?.unread, false);
  NodeAssert.equal(store.link(two.id, host).delivery?.unread, true);
  NodeAssert.equal(store.deliver(one.id, "new reply", true), undefined);
  NodeAssert.ok(store.deliver(one.id, "while hidden", false));
  store.markVisible();
  NodeAssert.equal(store.link(one.id, host).delivery?.unread, false);
  NodeAssert.equal(store.link(two.id, host).delivery?.unread, true);
});

NodeTest.test("saved replies stay with the bot, preserve the source, and clear with it", (t) => {
  const file = fixture(t);
  const store = new Library(file);
  const chat = store.newChat("loopy");
  store.message("loopy", "assistant", "Three beats", { chatId: chat.id });
  const id = store.data.messages[0]!.id;
  NodeAssert.throws(() => store.bookmark("bolt", chat.id, id, true));
  NodeAssert.throws(() => store.bookmark("loopy", undefined, id, true));
  store.bookmark("loopy", chat.id, id, true);
  const restored = new Library(file);
  const reply = restored.data.messages[0]!;
  NodeAssert.ok(reply.saved);
  NodeAssert.equal(reply.chatId, chat.id);
  restored.bookmark("loopy", chat.id, id, false);
  NodeAssert.equal(restored.data.messages[0]?.saved, false);
  restored.bookmark("loopy", chat.id, id, true);
  restored.clear("loopy", chat.id);
  NodeAssert.deepEqual(new Library(file).data.messages, []);
});

NodeTest.test(
  "0.3 imports the newest profile once and preserves existing local conversations",
  (t) => {
    const first = fixture(t),
      second = first + ".v2",
      current = first + ".v3";
    const old = new Library(first);
    old.message("loopy", "user", "First message");
    const newer = new Library(second, first);
    newer.message("loopy", "user", "Second message");
    const snapshot = NodeFS.readFileSync(second, "utf8");
    const library = new Library(current, second, first);
    NodeAssert.equal(library.data.messages.length, 2);
    NodeAssert.equal(library.bot("loopy").subscription, undefined);
    library.saveBot({
      ...library.bot("loopy"),
      subscription: { engine: "claude", model: "haiku", shareNotes: false },
    });
    NodeAssert.equal(new Library(current, second, first).bot("loopy").subscription?.model, "haiku");
    NodeAssert.equal(NodeFS.readFileSync(second, "utf8"), snapshot);
  },
);
