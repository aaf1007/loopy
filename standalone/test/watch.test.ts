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

function fixture(read: () => Promise<Page>) {
  const received: string[] = [];
  const watch = new Watch(
    link,
    {
      read,
      wait: async () => ({ timedOut: true, status: "running" }),
      question: async (_target, requestId) => ({ requestId, questions: [] }),
    },
    {
      update: () => {},
      attention: (state) => received.push(state),
      lost: (error) => {
        throw error;
      },
    },
  );
  return { watch, received };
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
