import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { replyState } from "./replyState";
import { type BriefRequest, useBrief } from "./useBrief";

const host = vi.hoisted(() => ({
  botsBriefApps: vi.fn(),
  botsBriefDraft: vi.fn(),
  botsBrief: vi.fn(),
}));
vi.mock("../../../lib/appState", () => ({ isAppActive: () => true }));
vi.mock("../../../state/server", () => ({ serverEnvironment: host }));
vi.mock("../../../state/use-atom-command", () => ({
  useAtomCommand: (command: unknown) => command,
}));
vi.mock("../../../state/query", () => ({ useEnvironmentQuery: () => ({}) }));

const source = {
  kind: "mail",
  key: "test",
  revision: 1,
  label: "Test",
  sample: true,
  account: "a",
} as const;
const projectId = ProjectId.make("app");
const target = {
  threadId: ThreadId.make("one"),
  projectId,
  reason: "approval",
  updatedAt: "today",
  title: "Task",
} as const;
const brief = {
  version: "a",
  coverage: [{ key: source.key, state: "checked" }],
  drafts: [],
  entries: [{ source: source.key, id: "x", revision: 1 }],
  decisions: [{ kind: "reply", source: source.key, entry: "x", related: [] }],
};
const success = (value: unknown) => ({ _tag: "Success", value });

function setup() {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host.botsBrief.mockReset().mockResolvedValue(success({ items: [target] }));
  host.botsBriefApps.mockReset().mockResolvedValue(success(brief));
  host.botsBriefDraft.mockReset();
  const onEdit = vi.fn();
  const onOpenThread = vi.fn();
  const request: BriefRequest = {
    bot: { id: "bot", revision: 2 } as BriefRequest["bot"],
    environmentId: EnvironmentId.make("home"),
    projectIds: [projectId],
    access: { sources: [source], version: "a", unavailable: false },
    sources: [source],
    checkFixes: false,
    edits: [],
    onOpenThread,
    onEdit,
  };
  let current: ReturnType<typeof useBrief>;
  function Panel() {
    const model = useBrief(request);
    useLayoutEffect(() => {
      current = model;
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const render = () => act(() => root.render(<Panel />));
  render();
  return {
    get model() {
      return current;
    },
    request,
    render,
    onEdit,
    onOpenThread,
    hide: () => act(() => root.render(null)),
    [Symbol.dispose]() {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}

it("only opens a matching decision, never a stale one or a late response after unmount", async () => {
  using view = setup();
  await act(async () => {
    await view.model.open(target);
  });
  expect(view.onOpenThread).toHaveBeenCalledWith(target.threadId);
  host.botsBrief.mockResolvedValueOnce(success({ items: [{ ...target, updatedAt: "later" }] }));
  await act(async () => {
    await view.model.open(target);
  });
  const late = Promise.withResolvers<unknown>();
  host.botsBrief.mockReturnValueOnce(late.promise);
  const pending = act(() => {
    void view.model.open(target);
  });
  await pending;
  view.hide();
  await act(async () => late.resolve(success({ items: [target] })));
  expect(view.onOpenThread).toHaveBeenCalledTimes(1);
});

it("rechecks with IDs only and retains the edit when desktop saved first", async () => {
  using view = setup();
  await act(async () => {
    await view.model.run();
  });
  const before = replyState(view.model.items[0]!, view.model.context!);
  const edit = before.localEdit("private phone text");
  view.request.edits = [edit];
  view.render();
  host.botsBriefApps.mockResolvedValueOnce(
    success({
      ...brief,
      drafts: [{ ...edit, text: "desktop", version: 5 }],
    }),
  );
  await act(async () => {
    await view.model.onSave(
      view.model.items[0]!,
      before.change("keep", edit.text, null)!,
      before.reviewKey,
    );
  });
  expect(host.botsBriefApps.mock.lastCall?.[0].input).toEqual({
    id: "bot",
    revision: 2,
    timeZone: expect.any(String),
    editing: ["x"],
    sources: [{ key: source.key, revision: 1 }],
  });
  expect(host.botsBriefDraft).not.toHaveBeenCalled();
  expect(view.onEdit).not.toHaveBeenCalled();
  expect(view.model.items[0]).toMatchObject({ edit, saved: { text: "desktop" } });
});

it("serializes saves and keeps unconfirmed edits after losing access mid-write", async () => {
  using view = setup();
  await act(async () => {
    await view.model.run();
  });
  const state = replyState(view.model.items[0]!, view.model.context!);
  view.request.edits = [state.localEdit("unsaved")];
  view.render();
  const write = () =>
    view.model.onSave(
      view.model.items[0]!,
      state.change("keep", "unsaved", null)!,
      state.reviewKey,
    );
  const late = Promise.withResolvers<unknown>();
  host.botsBriefDraft.mockReturnValueOnce(late.promise);
  let pending: Promise<boolean>;
  await act(async () => {
    pending = write();
    await write();
  });
  expect(host.botsBriefDraft).toHaveBeenCalledTimes(1);
  view.hide();
  late.resolve(success({ version: 1, text: "unsaved" }));
  expect(await pending!).toBe(false);
  expect(view.onEdit).not.toHaveBeenCalled();
  view.render();
  expect(view.model.context).toBeNull();
  await act(async () => {
    await view.model.run();
  });
  expect(view.model.items[0]?.edit?.text).toBe("unsaved");
});
