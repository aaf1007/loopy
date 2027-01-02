import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";
import { Watch } from "../src/watch.ts";
import type { Message, Page, Thread } from "../src/t3/thread.ts";

const link = {
  id: "link",
  botId: "bolt",
  environmentId: "studio",
  threadId: "thread",
  projectId: "cue",
  title: "Export",
  project: "Cue",
  createdAt: 0,
};
function page(text: string, extra: Partial<Thread> = {}, changes: Partial<Message> = {}): Page {
  return {
    thread: {
      projectId: "cue",
      threadId: "thread",
      title: "Export",
      providerInstanceId: "provider",
      model: "test",
      runtimeMode: "approval-required",
      status: "completed",
      latestRunId: "run",
      activeRunId: null,
      itemCount: 1,
      runCount: 1,
      updatedAt: "now",
      pendingRequestCount: 0,
      archived: false,
      ...extra,
    },
    items: [
      {
        position: 2,
        type: "assistant_message",
        status: "completed",
        itemId: "reply",
        runId: "run",
        updatedAt: "now",
        text,
        textTruncated: false,
        ...changes,
      },
    ],
    nextPosition: 2,
    hasMore: false,
  };
}

function fixture(
  read: () => Promise<Page>,
  question: (requestId: string) => Promise<{ requestId: string; questions: [] }> = async (
    requestId,
  ) => ({
    requestId,
    questions: [],
  }),
) {
  const received: string[] = [];
  let updates = 0;
  const watch = new Watch(
    link,
    {
      read,
      wait: async () => ({ timedOut: true, status: "running" }),
      question: async (_target, requestId) => question(requestId),
    },
    {
      update: () => updates++,
      attention: (state) => received.push(state),
      lost: (error) => {
        throw error;
      },
    },
  );
  return { watch, received, updates: () => updates };
}

NodeTest.test(
  "a late response cannot overwrite a newer page or restore an unlinked thread",
  async () => {
    const first = Promise.withResolvers<Page>();
    const last = Promise.withResolvers<Page>();
    const queue = [first.promise, Promise.resolve(page("new")), last.promise];
    const { watch } = fixture(() => queue.shift()!);
    const old = watch.focus(true);
    await watch.refresh();
    first.resolve(page("old"));
    await old;
    NodeAssert.equal(watch.feed.preview, "new");
    const pending = watch.refresh();
    watch.close();
    last.resolve(page("after close"));
    await pending;
    NodeAssert.equal(watch.feed.preview, "new");
  },
);

NodeTest.test(
  "question and completion are reported once, even across extra refreshes",
  async (t) => {
    let current = page("working", { status: "running", activeRunId: "run" });
    const { watch, received } = fixture(async () => current);
    t.after(() => watch.close());
    await watch.focus(true);
    current = page("waiting", {
      status: "running",
      pendingRequestCount: 1,
      pendingQuestionRequestIds: ["q"],
    });
    await watch.refresh();
    NodeAssert.equal(watch.feed.question?.requestId, "q");
    await watch.refresh();
    current = page("finished");
    await watch.refresh();
    await watch.refresh();
    NodeAssert.deepEqual(received, ["Question", "Done"]);
    NodeAssert.equal(watch.feed.question, undefined);
    await watch.focus(false);
    NodeAssert.equal(watch.feed.messages.length, 0);
  },
);

NodeTest.test(
  "an unfocused watcher loads a pending question without retaining messages",
  async (t) => {
    const current = page("answer", {
      pendingRequestCount: 1,
      pendingQuestionRequestIds: ["q"],
    });
    const { watch } = fixture(async () => current);
    t.after(() => watch.close());
    await watch.focus(false);
    NodeAssert.equal(watch.feed.question?.requestId, "q");
    NodeAssert.deepEqual(watch.feed.messages, []);
  },
);

NodeTest.test(
  "pending question identity and run changes update even when the count stays fixed",
  async (t) => {
    let current = page("answer", {
      pendingRequestCount: 1,
      pendingQuestionRequestIds: ["q1"],
    });
    const { watch, updates } = fixture(async () => current);
    t.after(() => watch.close());
    await watch.focus(false);
    const first = updates();
    current = page("answer", {
      pendingRequestCount: 1,
      pendingQuestionRequestIds: ["q2"],
    });
    await watch.refresh();
    NodeAssert.equal(watch.feed.question?.requestId, "q2");
    NodeAssert.ok(updates() > first);
    const second = updates();
    current = page("new run", { latestRunId: "run-2" }, { runId: "run-2" });
    await watch.refresh();
    NodeAssert.equal(watch.feed.preview, "new run");
    NodeAssert.ok(updates() > second);
  },
);

NodeTest.test(
  "failed question reads leave a safe empty question and rollback clears stale preview",
  async (t) => {
    let current = page("old answer", { itemCount: 2 });
    const { watch } = fixture(
      async () => current,
      async () => {
        throw new Error("gone");
      },
    );
    t.after(() => watch.close());
    await watch.focus(false);
    current = page("", {
      itemCount: 1,
      status: "rolled_back",
      pendingRequestCount: 1,
      pendingQuestionRequestIds: ["q"],
    });
    await watch.refresh();
    NodeAssert.equal(watch.feed.preview, "");
    NodeAssert.equal(watch.feed.question, undefined);
    NodeAssert.deepEqual(watch.feed.messages, []);
  },
);

NodeTest.test("a partial answer can be expanded, and the next update keeps the text", async (t) => {
  const partial = page("part ", {}, { textTruncated: true, nextTextOffset: 5 });
  const pages = [partial, page("two"), partial];
  const { watch } = fixture(async () => pages.shift()!);
  t.after(() => watch.close());
  await watch.focus(true);
  await watch.moreText("reply");
  await watch.refresh();
  NodeAssert.equal(watch.feed.messages[0]?.text, "part two");
  NodeAssert.equal(watch.feed.messages[0]?.textTruncated, false);
});

NodeTest.test(
  "a refresh in flight preserves concurrently loaded history and expanded text",
  async (t) => {
    const first = {
      ...page("part ", {}, { textTruncated: true, nextTextOffset: 5 }),
      earlierPosition: 2,
    };
    const pending = Promise.withResolvers<Page>();
    const pages = [
      Promise.resolve(first),
      pending.promise,
      Promise.resolve(page("past", {}, { itemId: "past", position: 0 })),
      Promise.resolve(page("two")),
    ];
    const { watch } = fixture(() => pages.shift()!);
    t.after(() => watch.close());
    await watch.focus(true);
    const refresh = watch.refresh();
    await watch.earlier();
    await watch.moreText("reply");
    pending.resolve(first);
    await refresh;
    NodeAssert.equal(watch.feed.earlier, false);
    NodeAssert.deepEqual(
      watch.feed.messages.map((item) => item.text),
      ["past", "part two"],
    );
  },
);

NodeTest.test(
  "a rollback replaces a focused transcript starting before the old cursor",
  async (t) => {
    let rolledBack = false;
    const restored = page("restored", { itemCount: 1, status: "rolled_back" }, { position: 1 });
    const watch = new Watch(
      link,
      {
        read: async (_target, options) => {
          if (!rolledBack) return page("superseded", { itemCount: 2 });
          return options?.afterPosition == null ? restored : { ...restored, items: [] };
        },
        wait: async () => ({ timedOut: true, status: "running" }),
        question: async (_target, requestId) => ({ requestId, questions: [] }),
      },
      { update() {}, attention() {}, lost: NodeAssert.fail },
    );
    t.after(() => watch.close());
    await watch.focus(true);
    rolledBack = true;
    await watch.refresh();
    NodeAssert.deepEqual(watch.feed.messages, restored.items);
  },
);

NodeTest.test(
  "chat shows a complete short answer and flags longer excerpts across focus changes",
  async (t) => {
    const answer = "Here is the corrected line. ".repeat(25).trim();
    let current = page(answer);
    const { watch } = fixture(async () => current);
    t.after(() => watch.close());
    await watch.refresh();
    NodeAssert.equal(watch.feed.preview, answer);
    NodeAssert.ok(!watch.feed.previewTruncated);
    current = page(answer.repeat(4));
    await watch.focus(true);
    NodeAssert.ok(watch.feed.preview.length <= 1200);
    NodeAssert.ok(watch.feed.previewTruncated);
    NodeAssert.equal(watch.feed.messages[0]?.text, answer.repeat(4));
    current = page(answer, {}, { textTruncated: true });
    await watch.focus(false);
    NodeAssert.ok(watch.feed.previewTruncated);
    NodeAssert.deepEqual(watch.feed.messages, []);
    current = page("", { latestRunId: "new" });
    await watch.refresh();
    NodeAssert.equal(watch.feed.preview, "");
    NodeAssert.ok(!watch.feed.previewTruncated);
  },
);
