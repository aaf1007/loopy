import { ThreadId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { isViewMessage } from "./bridge";
import { ChatEditors, currentScope, prepareChatCommand } from "./chatActions";
import type { ChatAction, ChatMessage } from "./chatMessages";
import type { ChatAccess } from "./connection/chat";
import { createReadOnlyThreadsController, type ReadOnlyThreadsState } from "./threads/controller";
import {
  FakeReadOnlyThreadsRuntime,
  FIXTURE_ENV_LOCAL as environmentId,
  FIXTURE_PROVIDER_ID as provider,
  makeApprovalRequestItem,
  makeProjectShell,
  makeRun,
  makeRuntimeRequest,
  makeShellSnapshot,
  makeThreadProjection,
  makeThreadShell,
  makeUserInputRequestItem,
} from "./threads/testFixtures";

const threadId = ThreadId.make("a");
const projectId = "p";
const draft = { provider, model: "replay-dev", text: "Hello" };
const replay = {
  id: provider,
  name: "Replay",
  modes: undefined,
  models: [{ id: draft.model, name: "Replay", preferred: true }],
};
const access: ChatAccess = { mode: "write", providers: [replay] };

function live(
  kind: "new" | "idle" | "running" | "command" | "user_input",
  worktreePath: string | null = null,
) {
  const runtime = new FakeReadOnlyThreadsRuntime();
  const controller = createReadOnlyThreadsController({
    adapter: runtime.adapter,
    pathOptions: { platform: "linux" },
    initialWorkspaceFolders: [{ path: worktreePath ?? "/repo" }],
  });
  runtime.setConnection({
    environmentId,
    environmentLabel: "Local",
    phase: "connected",
    error: null,
  });
  runtime.emitShell({
    environmentId,
    status: "live",
    snapshot: makeShellSnapshot({
      projects: [makeProjectShell({ id: projectId, title: "Repo", workspaceRoot: "/repo" })],
      threads: [makeThreadShell({ id: threadId, projectId, title: "Thread", worktreePath })],
    }),
    error: null,
    generation: 1,
    removedAt: new Map(),
  });
  if (kind !== "new") {
    const request = { threadId, id: "item", requestId: "request", ordinal: 1 };
    runtime.pushThreadStreamItem(
      { environmentId, threadId },
      {
        kind: "snapshot",
        snapshotSequence: 1,
        projection: makeThreadProjection({
          threadId,
          projectId,
          worktreePath,
          runs: kind === "running" ? [makeRun({ threadId, id: "r", status: "running" })] : [],
          runtimeRequests:
            kind === "command" || kind === "user_input"
              ? [makeRuntimeRequest({ id: request.requestId, kind })]
              : [],
          items:
            kind === "command"
              ? [makeApprovalRequestItem({ ...request, prompt: "Review command" })]
              : kind === "user_input"
                ? [makeUserInputRequestItem({ ...request, question: "Continue?" })]
                : [],
        }),
      },
    );
    controller.openThread(threadId);
  }
  const state = controller.getState();
  controller.dispose();
  return state;
}

function message(
  state: ReadOnlyThreadsState,
  action: ChatAction = { kind: "send", draft },
): ChatMessage {
  const scope = currentScope(state);
  if (!scope) throw new Error("Missing test scope");
  return { type: "chat", scope, action };
}

it("creates the thread on the chosen worktree and never retries a prompt on socket loss", () => {
  const state = live("new", "/repo-sibling");
  expect(prepareChatCommand(state, access, message(state))).toMatchObject({
    type: "send",
    input: {
      runtimeMode: "approval-required",
      resendAfterSocketLoss: false,
      dispatchMode: "start",
      bootstrap: {
        createThread: {
          projectId,
          worktreePath: "/repo-sibling",
          modelSelection: { instanceId: provider, model: draft.model },
        },
      },
    },
  });
});
it("keeps an existing thread's access mode and model options when replying", () => {
  const state = live("idle");
  const command = prepareChatCommand(state, access, message(state));
  expect(command).toMatchObject({
    type: "send",
    input: { threadId, runtimeMode: "full-access", resendAfterSocketLoss: false },
  });
  expect(command?.input).not.toHaveProperty("bootstrap");
  expect(command?.input).not.toHaveProperty("modelSelection");
});
it("rejects stale targets, unavailable models and unsupported access modes", () => {
  const state = live("idle");
  const send = message(state);
  expect(prepareChatCommand(live("new"), access, send)).toBeNull();
  expect(prepareChatCommand(live("idle", "/other"), access, send)).toBeNull();
  expect(prepareChatCommand({ ...state, viewVisible: false }, access, send)).toBeNull();
  expect(prepareChatCommand(state, { ...access, mode: "read-only" }, send)).toBeNull();
  expect(
    prepareChatCommand(
      state,
      { ...access, providers: [{ ...replay, modes: ["approval-required"] }] },
      send,
    ),
  ).toBeNull();
  expect(
    prepareChatCommand(
      state,
      access,
      message(state, { kind: "send", draft: { ...draft, model: "missing" } }),
    ),
  ).toBeNull();
});
it("only stops the currently active run", () => {
  const state = live("running");
  expect(prepareChatCommand(state, access, message(state))).toBeNull();
  expect(
    prepareChatCommand(state, access, message(state, { kind: "stop", runId: "old" })),
  ).toBeNull();
  expect(prepareChatCommand(state, access, message(state, { kind: "stop", runId: "r" }))).toEqual({
    type: "stop",
    input: { threadId, runId: "r" },
  });
});
it("rejects stale and unoffered decisions and handles an approval once even before the next snapshot", async () => {
  const state = live("command");
  const requestId = "request";
  const decision = message(state, { kind: "approve", requestId, decision: "accept" });
  expect(prepareChatCommand(live("idle"), access, decision)).toBeNull();
  expect(
    prepareChatCommand(
      state,
      access,
      message(state, { kind: "approve", requestId, decision: "acceptAlways" }),
    ),
  ).toBeNull();
  const editors = new ChatEditors();
  const execute = vi.fn(async () => true);
  const approve = () => editors.handle(state, access, decision, execute, () => {});
  await Promise.all([approve(), approve()]);
  await approve();
  expect(execute).toHaveBeenCalledExactlyOnceWith({
    type: "approve",
    input: { threadId, requestId, decision: "accept" },
  });
});
it("requires complete question answers", () => {
  const state = live("user_input");
  const requestId = "request";
  expect(
    prepareChatCommand(state, access, message(state, { kind: "answer", requestId, answers: {} })),
  ).toBeNull();
  expect(
    prepareChatCommand(
      state,
      access,
      message(state, {
        kind: "answer",
        requestId,
        answers: { "q-1": { selectedOptionValues: ["Yes"] } },
      }),
    ),
  ).toMatchObject({ type: "answer", input: { threadId, requestId, answers: { "q-1": "Yes" } } });
});
it("restores unfinished answers for the same pending question without submitting them", async () => {
  const state = live("user_input");
  const editors = new ChatEditors();
  const execute = vi.fn(async () => true);
  const answers = { "q-1": { selectedOptionValues: ["Yes"], customAnswer: "First draft" } };
  const requestId = "request";
  const save = message(state, { kind: "draft-answer", requestId, answers });
  expect(isViewMessage(save)).toBe(true);
  await editors.handle(state, access, save, execute, () => {});
  expect(editors.view(save.scope).answerDraft).toEqual({ requestId, answers });
  expect(editors.view(message(live("user_input", "/other")).scope).answerDraft).toBeUndefined();
  expect(execute).not.toHaveBeenCalled();
  editors.discardResolvedAnswers(live("idle"));
  expect(editors.view(save.scope).answerDraft).toBeUndefined();
  await editors.handle(live("idle"), access, save, execute, () => {});
  expect(editors.view(save.scope).answerDraft).toBeUndefined();
  await editors.handle(state, access, save, execute, () => {});
  editors.clear();
  expect(editors.view(save.scope).answerDraft).toBeUndefined();
});
it("preserves an unconfirmed draft in its scope and only retries on an explicit send", async () => {
  const state = live("new");
  const editors = new ChatEditors();
  const send = message(state);
  const execute = vi
    .fn()
    .mockRejectedValueOnce(new Error("private server error"))
    .mockResolvedValueOnce(true);
  const submit = () => editors.handle(state, access, send, execute, () => {});
  await submit();
  expect(editors.view(send.scope)).toMatchObject({
    draft,
    pending: false,
    error: expect.stringContaining("not confirmed"),
  });
  expect(editors.view(send.scope).error).not.toContain("private");
  expect(editors.view(message(live("idle")).scope).draft).toBeNull();
  expect(editors.view(message(live("new", "/other")).scope).draft).toBeNull();
  expect(execute).toHaveBeenCalledTimes(1);
  expect(await submit()).toBeTruthy();
  expect(editors.view(send.scope)).toMatchObject({ draft: null, pending: false, error: null });
});

it("ignores late completion after disconnecting and pairing again", async () => {
  const editors = new ChatEditors();
  const state = live("new");
  const send = message(state);
  const pending = Promise.withResolvers<boolean>();
  const first = editors.handle(
    state,
    access,
    send,
    () => pending.promise,
    () => {},
  );
  editors.clear();
  const next = { ...draft, text: "Fresh draft" };
  await editors.handle(
    state,
    access,
    message(state, { kind: "draft", draft: next }),
    async () => false,
    () => {},
  );
  pending.resolve(true);
  expect(await first).toBeUndefined();
  expect(editors.view(send.scope)).toMatchObject({ draft: next, pending: false, error: null });
});

it("only sends reviewed snapshots, retaining unsaved text on failure and dropping it on success", async () => {
  const state = live("new");
  const editors = new ChatEditors();
  const { scope } = message(state);
  const execute = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  const action = (a: ChatAction) =>
    editors.handle(state, access, message(state, a), execute, () => {});
  const snapshot = {
    label: "notes.md#L2",
    href: "./notes.md#L2",
    text: "```\nprivate draft\n```",
    dirty: true,
  };
  expect(editors.attach(scope, snapshot)).toBeNull();
  const first = editors.view(scope).attachments[0]!;
  expect(first).not.toHaveProperty("text");
  expect(editors.view(message(live("idle")).scope).attachments).toEqual([]);
  expect(editors.view(message(live("new", "/other")).scope).attachments).toEqual([]);
  await action({ kind: "send", draft });
  expect(execute).not.toHaveBeenCalled();
  const submit = () => action({ kind: "send", draft, contextIds: [first.id] });
  await submit();
  expect(editors.view(scope).attachments).toEqual([first]);
  expect(execute.mock.calls[0]?.[0].input.message.text).toBe(
    "Hello\n\nEditor snapshot [notes.md#L2](./notes.md#L2) (unsaved changes)\n````\n" +
      snapshot.text +
      "\n````",
  );
  await submit();
  expect(editors.view(scope).attachments).toEqual([]);
});

it("removes attachments and refuses stale IDs or an oversized snapshot", async () => {
  const state = live("idle");
  const editors = new ChatEditors();
  const { scope } = message(state);
  const file = { label: "a.txt", href: "./a.txt", text: "selected", dirty: false };
  expect(editors.attach(scope, { ...file, text: "x".repeat(120000) })).toContain("too large");
  editors.attach(scope, file);
  const id = editors.view(scope).attachments[0]!.id;
  const execute = vi.fn(async () => true);
  const action = (a: ChatAction) =>
    editors.handle(state, access, message(state, a), execute, () => {});
  await action({ kind: "remove-context", id });
  await action({ kind: "send", draft, contextIds: [id] });
  expect(execute).not.toHaveBeenCalled();
  await action({ kind: "send", draft });
  expect(execute).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      input: expect.objectContaining({ message: expect.objectContaining({ text: draft.text }) }),
    }),
  );
});
