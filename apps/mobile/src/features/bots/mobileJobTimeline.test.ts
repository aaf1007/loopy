import { RunId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { orderJobPosts, placeJobPosts } from "./mobileJobTimeline";

const at = (second: number) => `2026-12-28T12:00:0${second}.000Z`;
const runId = RunId.make("original");
const job = { id: "first", createdAt: at(2), workerRun: null, content: "approved" };
const question = {
  id: "question",
  type: "message" as const,
  message: { role: "user", runId },
  createdAt: at(1),
};
const reply = {
  id: "reply",
  type: "message" as const,
  message: { role: "assistant", runId },
  createdAt: at(3),
};
const later = {
  ...question,
  id: "later",
  createdAt: at(4),
  message: { role: "user", runId: RunId.make("next") },
};
it("keeps each card under the original exchange across later messages and work rows", () => {
  const second = { ...job, createdAt: at(5), id: "second", content: "stopped" };
  const rows = [
    question,
    reply,
    { type: "work-toggle" as const, id: "run", createdAt: at(3) },
    later,
  ];
  expect(placeJobPosts(rows, [job, second])).toEqual(
    new Map([
      ["reply", ["approved"]],
      ["later", ["stopped"]],
    ]),
  );
});
it("prefers the worker run over the request time, even across clock skew", () => {
  const posts = [{ ...job, createdAt: at(0), workerRun: runId }];
  expect(placeJobPosts([question, reply, later], posts)?.get(reply.id)).toEqual(["approved"]);
});
it("keeps requests before the first user message, including on an empty Home", () => {
  expect(placeJobPosts([], [job])?.get(null)).toEqual(["approved"]);
  expect(placeJobPosts([later], [job, { ...job, id: "next", content: "next" }])?.get(null)).toEqual(
    ["approved", "next"],
  );
  expect(placeJobPosts([question], undefined)).toBeNull();
});

it("opens a draft Home on its latest request and keeps conversations chronological", () => {
  const passed = { ...job, id: "old", createdAt: at(0), content: "passed" };
  const pending = { ...job, id: "new", createdAt: at(5), content: "approve" };
  const posts = [job, pending, passed];
  expect(orderJobPosts(posts, "draft")).toEqual([pending, job, passed]);
  expect(orderJobPosts(posts, "conversation")).toEqual([passed, job, pending]);
  expect(posts).toEqual([job, pending, passed]);
  expect(orderJobPosts([], "draft")).toBeUndefined();
});
