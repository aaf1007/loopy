import {
  CheckpointId,
  NodeId,
  ProjectId,
  ProviderTurnId,
  RunId,
  ThreadId,
  type SideExchange,
} from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import {
  assignmentFollowUp,
  assignmentInChat,
  assignmentResult,
  sideExchangeStatus,
  sideReplyText,
  assignmentTarget,
  sideComposer,
  sideRequest,
} from "./assignmentChat.ts";

const turn = { runId: RunId.make("worker"), providerTurnId: ProviderTurnId.make("turn") };
const check = {
  runId: turn.runId,
  checkpointId: CheckpointId.make("tested"),
  revision: "b".repeat(40),
};
const task = {
  threadId: ThreadId.make("parent"),
  childThreadId: ThreadId.make("child"),
  id: NodeId.make("test"),
  origin: "app_owned",
  runId: RunId.make("lead"),
  botAssignment: {
    lead: { id: "bolt", revision: 2 },
    member: { id: "scout", revision: 1, name: "Scout", role: "Tester" },
    projectId: ProjectId.make("cue"),
    sourceRevision: "a".repeat(40),
    automatic: true,
  },
} as const;
const target = assignmentTarget(task)!;
const guide = "Check the last frame";
const active = { mode: "answer", turn } as const;
const finished = { mode: "answer", turn: null, check } as const;

it("only addresses a run with an assigned local child on its owning host", () => {
  expect(target).toMatchObject({ taskId: task.id, assignment: task.botAssignment });
  expect(assignmentTarget({ ...task, origin: "provider_native" })).toBeUndefined();
  expect(assignmentTarget({ ...task, childThreadId: null })).toBeUndefined();
  expect(assignmentTarget({ ...task, runId: null })).toBeUndefined();
  const { botAssignment: _, ...unassigned } = task;
  expect(assignmentTarget(unassigned)).toBeUndefined();
});

it("keeps assignment chats with the owning lead, thread and project across profile edits", () => {
  const { projectId, lead } = task.botAssignment;
  const parent = {
    id: task.threadId,
    projectId,
    bot: { ...lead, projectId, home: false, revision: 3 },
  };
  expect(assignmentInChat(task, parent)).toEqual(target);
  for (const other of [
    null,
    { ...parent, id: ThreadId.make("unrelated") },
    { ...parent, projectId: ProjectId.make("elsewhere") },
    { ...parent, bot: { ...parent.bot, id: "someone-else" } },
    { ...parent, bot: { ...parent.bot, leadId: "another-lead" } },
    { ...parent, botAssignment: task.botAssignment },
  ])
    expect(assignmentInChat(task, other)).toBeUndefined();
});

it("previews one accessible result without substituting stale progress or echoing a reply", () => {
  const completed = { status: "completed", result: "Both hidden.  No captions." } as const;
  const feed = { access: finished, messages: [] };
  expect(assignmentResult(completed, feed)).toBe("Both hidden. No captions.");
  expect(assignmentResult({ ...completed, status: "running" }, feed)).toBeNull();
  expect(assignmentResult({ ...completed, result: null }, feed)).toBeNull();
  expect(assignmentResult({ ...completed, botResultBlocked: "access" }, feed)).toBeNull();
  expect(assignmentResult(completed, undefined)).toBeNull();
  expect(
    assignmentResult(completed, { access: { mode: "archived", turn: null }, messages: [] }),
  ).toBeNull();
  const receipt: SideExchange = {
    id: "one",
    text: "What did you find?",
    action: "ask",
    sentAt: "2026-03-17T19:15:12Z",
    reply: { type: "progress", text: completed.result },
  };
  expect(assignmentResult(completed, { ...feed, messages: [receipt] })).toBeNull();
  expect(assignmentResult({ ...completed, result: "a".repeat(400) }, feed)).toHaveLength(281);
});

it("describes only the actions available for this worker", () => {
  const prompt = (access: Parameters<typeof sideComposer>[0]["access"], paused = false) =>
    sideComposer({ access, draft: null, canCheck: false, paused }).placeholder;
  expect(prompt(undefined)("Scout", false)).toBe("");
  expect(prompt({ mode: "archived", turn: null })("Scout", false)).toBe("");
  expect(prompt(active)("Scout", false)).toBe("Message Scout…");
  expect(prompt(active, true)("Scout", false)).toBe("Ask about this task…");
  expect(prompt(finished)("Scout", true)).toBe("Ask about the result…");
  expect(prompt({ mode: "progress", turn: null })("Scout", true)).toBe(
    "Ask for recorded progress…",
  );
  expect(prompt({ mode: "progress", turn })("Scout", false)).toBe("Message Scout…");
});

it("pins guidance on the first keystroke, even after the worker finishes", () => {
  const initial = sideComposer({ access: active, draft: null, canCheck: true });
  const draft = initial.edit("Check", "first");
  const next = sideComposer({ access: finished, draft, canCheck: true });
  expect(next.offerFollowUp).toBe(true);
  const edited = next.edit(guide, "second")!;
  expect(sideRequest(target, edited, true)).toEqual({
    kind: "post",
    input: { target, input: { text: guide, id: "second", action: "guide", turn } },
  });
  expect(next.edit("", "third")).toBeNull();
});

it("never turns a paused question or stale guidance into new work", () => {
  const paused = sideComposer({ access: active, paused: true, draft: null, canCheck: true });
  expect(paused.offerCheck).toBe(false);
  const draft = paused.edit(" What have you found? ", "question")!;
  expect(sideRequest(target, draft, true)).toMatchObject({
    kind: "post",
    input: { input: { text: "What have you found?", action: "ask" } },
  });
  expect(paused.edit(guide, "stopped")).toEqual({ id: "stopped", text: guide, turn: null });
  const done = sideComposer({ access: finished, draft: null, canCheck: true });
  const follow = done.edit(guide, "new")!;
  expect(sideRequest(target, follow, true)).toEqual({
    kind: "check",
    input: { target, id: "new", check, text: guide },
  });
  expect(sideRequest(target, follow, false).kind).toBe("post");
  expect(sideComposer({ access: finished, draft: null, canCheck: false }).offerFollowUp).toBe(
    false,
  );
});

it("does not repeat an uncertain check or keep using a draft that the host received", () => {
  const draft = { id: "uncertain", text: guide, turn: null, check };
  const message: SideExchange = {
    id: draft.id,
    text: guide,
    action: "guide",
    check,
    sentAt: "2026-03-17T19:15:12Z",
    reply: { type: "interrupted" },
  };
  const state = sideComposer({ access: finished, messages: [message], draft, canCheck: true });
  expect(state.text).toBe("");
  expect(state.offerFollowUp).toBe(false);
  const resumed = sideComposer({ access: active, messages: [message], draft, canCheck: true });
  expect(resumed.edit(guide, "next")).toEqual({ id: "next", text: guide, turn });
});

it("keeps stopped progress compact without changing quoted answers or code indentation", () => {
  const text = "One subtitle is visible.\n\n\n\nStopped by user";
  expect(sideReplyText({ type: "progress", text })).toBe(
    "One subtitle is visible.\n\nStopped by user",
  );
  expect(sideReplyText({ type: "answer", text })).toBe(text);
  expect(sideReplyText({ type: "progress", text: "Trace\r\n \r\n\t\r\n  at main()" })).toBe(
    "Trace\n\n  at main()",
  );
  expect(sideReplyText({ type: "sent" })).toBeNull();
  expect(sideReplyText(null)).toBeNull();
});

it("distinguishes a recorded update from a reply and a separate checkout from live guidance", () => {
  const request = {
    id: "one",
    text: guide,
    action: "guide",
    sentAt: "2026-03-17T19:15:12Z",
  } as const;
  const status = (reply: SideExchange["reply"]) => sideExchangeStatus({ ...request, reply });
  expect(status({ type: "progress", text: "Working" })).toBe("Recorded progress");
  expect(status({ type: "answer", text: "Working" })).toBeNull();
  expect(status({ type: "interrupted" })).toContain("unconfirmed");
  expect(status({ type: "sent" })).toBe("Check sent to this assignment.");
  expect(sideExchangeStatus({ ...request, check, reply: { type: "sent" } })).toContain(
    "separate working copy",
  );
});

it("opens only the reported follow-up under the same chat, project and private membership", () => {
  const child = { ...task, id: NodeId.make("next"), childThreadId: ThreadId.make("next-thread") };
  const request: SideExchange = {
    id: "ask",
    action: "guide",
    text: guide,
    check,
    sentAt: "2026-03-17T19:15:12Z",
    reply: { type: "sent", taskId: child.id },
  };
  expect(assignmentFollowUp(target, request, [task, child])).toBe(child);
  expect(
    assignmentFollowUp(target, { ...request, reply: { type: "review" } }, [child]),
  ).toBeUndefined();
  for (const other of [
    { ...child, origin: "provider_native" as const },
    { ...child, threadId: ThreadId.make("other-chat") },
    { ...child, botAssignment: { ...task.botAssignment, projectId: ProjectId.make("other") } },
    { ...child, botAssignment: { ...task.botAssignment, lead: { id: "loopy", revision: 1 } } },
    {
      ...child,
      botAssignment: {
        ...task.botAssignment,
        member: { ...task.botAssignment.member, id: "other" },
      },
    },
  ])
    expect(assignmentFollowUp(target, request, [other])).toBeUndefined();
});
