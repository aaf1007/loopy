import {
  EnvironmentId,
  ThreadId,
  type PreviewEvent,
  type PreviewListResult,
  type PreviewSessionSnapshot,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

const atoms = vi.hoisted(() => ({ list: null as unknown, events: null as unknown }));

vi.mock("@t3tools/client-runtime/state/preview", () => ({
  createPreviewEnvironmentAtoms: () => ({ list: () => atoms.list, events: () => atoms.events }),
}));
vi.mock("../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("./query", () => ({}));
vi.mock("./session", () => ({}));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: Atom.Atom<unknown>) => appAtomRegistry.get(atom),
}));

import { appAtomRegistry } from "./atom-registry";
import { addOpenedBrowserTab, useThreadServerBrowserTabs } from "./preview";

const environmentId = EnvironmentId.make("env");
const threadId = ThreadId.make("thread");
const tab: PreviewSessionSnapshot = {
  threadId,
  tabId: "tab-1",
  runtime: "server",
  navStatus: { _tag: "Loading", url: "http://localhost:5173/", title: "" },
  canGoBack: false,
  canGoForward: false,
  updatedAt: "2026-01-01T00:00:00.000Z",
};

it("lists a tab this device opened before its event arrives, once, until it closes", () => {
  atoms.list = Atom.make(
    AsyncResult.success<PreviewListResult>({ serverEpoch: "a", revision: 1, sessions: [] }),
  );
  const events = Atom.make<AsyncResult.AsyncResult<PreviewEvent>>(AsyncResult.initial());
  atoms.events = events;
  const read = () =>
    useThreadServerBrowserTabs({ environmentId, threadId, enabled: true }).tabs.map(
      (entry) => entry.tabId,
    );
  const publish = (event: PreviewEvent) => appAtomRegistry.set(events, AsyncResult.success(event));
  const base = { threadId, tabId: "tab-1", serverEpoch: "a", createdAt: tab.updatedAt };
  expect(read()).toEqual([]);

  addOpenedBrowserTab({ environmentId, threadId }, tab);
  expect(read()).toEqual(["tab-1"]);

  publish({ ...base, type: "opened", revision: 2, snapshot: tab });
  expect(read()).toEqual(["tab-1"]);

  publish({ ...base, type: "closed", revision: 3 });
  expect(read()).toEqual([]);
});
