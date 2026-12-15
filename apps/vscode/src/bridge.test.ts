import { expect, it } from "vite-plus/test";
import { isHostMessage, isViewMessage } from "./bridge";
import { describeWorkspace } from "./workspace";

it("accepts only known sidebar actions with their exact fields", () => {
  expect(isViewMessage({ type: "file", href: "docs/setup.md#L12" })).toBe(true);
  expect(isViewMessage({ type: "ready" })).toBe(true);
  expect(isViewMessage({ type: "open", id: "a" })).toBe(true);
  expect(isViewMessage({ type: "checkout", id: "b" })).toBe(true);
  expect(isViewMessage({ type: "disconnect" })).toBe(true);
  for (const value of [
    { type: "file", href: "" },
    { type: "file", href: "file.md", root: "/" },
    { type: "file", href: 13 },
    { type: "open", id: "" },
    { type: "open", id: "a", url: "https://example.com" },
    { type: "checkout", id: 1 },
    { type: "connect", token: "token" },
    { type: "disconnect", id: "b" },
    { type: "send" },
    null,
    [],
    true,
    "ready",
    {},
    { type: "command" },
    { type: "ready", command: "run" },
  ]) {
    expect(isViewMessage(value)).toBe(false);
  }
});

it("rejects malformed workspace snapshots and unexpected private fields", () => {
  const local = { kind: "local", name: "checkout" };
  const snapshot = { type: "workspace", workspace: local };
  expect(isHostMessage(snapshot)).toBe(true);
  expect(isHostMessage({ ...snapshot, token: "private" })).toBe(false);
  expect(isHostMessage({ ...snapshot, type: "ready" })).toBe(false);
  for (const workspace of [
    null,
    {},
    { kind: "other" },
    { kind: "local" },
    { ...local, name: 12 },
    { ...local, name: "" },
    { ...local, path: "/private" },
    { kind: "empty", name: "test" },
  ]) {
    expect(isHostMessage({ type: "workspace", workspace })).toBe(false);
  }
});

it("shares only the folder label of trusted local workspaces", () => {
  const folder = { name: "checkout", uri: { scheme: "file", fsPath: "/private/checkout" } };
  const virtual = { name: "virtual", uri: { scheme: "git" } };
  expect(describeWorkspace(true, undefined, [folder])).toEqual({ kind: "local", name: "checkout" });
  expect(describeWorkspace(false, undefined, [folder])).toEqual({ kind: "restricted" });
  expect(describeWorkspace(true, "ssh-remote", [folder])).toEqual({ kind: "remote" });
  expect(describeWorkspace(true, undefined, [folder, virtual])).toEqual({ kind: "virtual" });
  expect(describeWorkspace(true, undefined, undefined)).toEqual({ kind: "empty" });
});

it("rejects chat messages that try to supply host-owned fields or malformed answers", () => {
  const chat = { type: "chat", scope: "s" };
  const draft = { text: "hi", provider: "replay", model: "question" };
  const action = { kind: "send", draft };
  expect(isViewMessage({ ...chat, action })).toBe(true);
  expect(isViewMessage({ ...chat, action, threadId: "other" })).toBe(false);
  expect(isViewMessage({ ...chat, action: { ...action, runtimeMode: "full-access" } })).toBe(false);
  expect(
    isViewMessage({ ...chat, action: { ...action, draft: { ...draft, projectId: "other" } } }),
  ).toBe(false);
  expect(
    isViewMessage({
      ...chat,
      action: { kind: "answer", requestId: "r", answers: { q: { selectedOptionValues: [true] } } },
    }),
  ).toBe(false);
});

it("never accepts editor paths, snapshot contents or Git refs supplied by the sidebar", () => {
  const attach = { type: "attach-file", scope: "draft" };
  const diff = { type: "diff", itemId: "item", path: "a.ts" };
  expect(isViewMessage(attach)).toBe(true);
  expect(isViewMessage({ ...attach, path: "/outside" })).toBe(false);
  expect(isViewMessage(diff)).toBe(true);
  expect(isViewMessage({ ...diff, ref: "HEAD" })).toBe(false);
  const send = {
    type: "chat",
    scope: "draft",
    action: {
      kind: "send",
      draft: { provider: "replay", model: "question", text: "hi" },
      contextIds: ["one"],
    },
  };
  expect(isViewMessage(send)).toBe(true);
  expect(
    isViewMessage({ ...send, action: { ...send.action, contextIds: [{ text: "other" }] } }),
  ).toBe(false);
});
