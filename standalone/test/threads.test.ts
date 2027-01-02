import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";
import {
  mergeMessages,
  threadURL,
  isWorking,
  threadState,
  type Message,
} from "../src/t3/thread.ts";

function message(position: number, text: string, status = "completed"): Message {
  return {
    position,
    itemId: "message-" + position,
    type: "assistant_message",
    text,
    status,
    textTruncated: false,
    updatedAt: "2027-01-01T01:00:00Z",
    runId: "test",
  };
}

NodeTest.test(
  "refresh replaces a streaming row in place and retains loaded history exactly once",
  () => {
    const first = [message(0, "One"), message(2, "Tw", "running")];
    const tail = [message(2, "Two"), message(7, "Three")];
    NodeAssert.deepEqual(mergeMessages(mergeMessages(first, tail), tail), [first[0], ...tail]);
  },
);

NodeTest.test(
  "only the returned hosted link for this environment and thread can open outside",
  () => {
    const allowed = "https://app.t3.codes/threads/home/mcp%3Aabc";
    NodeAssert.equal(threadURL("home", "mcp:abc", allowed), allowed);
    for (const url of [
      allowed + "?next=external",
      allowed + "#secret",
      allowed.replace("home", "other"),
      allowed.replace("abc", "other"),
      allowed.replace("app.t3.codes", "app.t3.codes.invalid"),
      "file:///tmp/abc",
      "https://app.t3.codes/threads/home/%GG",
    ])
      NodeAssert.equal(threadURL("home", "mcp:abc", url), null);
  },
);

NodeTest.test("a pending decision takes precedence over an active run", () => {
  const thread = { status: "running", pendingRequestCount: 1 };
  NodeAssert.equal(threadState(thread), "Needs approval");
  NodeAssert.equal(threadState({ ...thread, pendingQuestionRequestIds: ["q"] }), "Question");
  NodeAssert.equal(threadState({ ...thread, pendingRequestCount: 0 }), "Working");
  for (const status of ["running", "preparing", "waiting", "starting", "queued"])
    NodeAssert.ok(isWorking(status));
  for (const status of ["completed", "idle", "failed", "interrupted", "cancelled", "rolled_back"])
    NodeAssert.ok(!isWorking(status));
});
