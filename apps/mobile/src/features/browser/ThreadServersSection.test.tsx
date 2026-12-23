import { EnvironmentId, ThreadId, type DiscoveredLocalServer } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vite-plus/test";

type Row = { label: string; description: string; disabled: boolean; onPress: () => void };
type MenuRow = {
  actions: ReadonlyArray<{ id: string }>;
  onPressAction: (event: { nativeEvent: { event: string } }) => void;
};

const state = vi.hoisted(() => ({
  servers: [] as unknown[],
  capabilities: {} as object,
  tunnelOff: false,
  canStop: true,
  rows: [] as Row[],
  menus: [] as MenuRow[],
  calls: [] as unknown[],
  added: [] as unknown[],
  alerts: [] as unknown[],
  answer: null as unknown,
}));

vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("../../components/ui/ListRow", () => ({
  ListRow: (row: Row) => {
    state.rows.push(row);
    return null;
  },
}));
vi.mock("../../components/ui/ListSection", () => ({
  ListSection: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../components/ui/Menu", () => ({
  Menu: ({ children, ...menu }: MenuRow & { children: ReactNode }) => {
    state.menus.push(menu);
    return children;
  },
}));
vi.mock("../../components/ui/Dialog", () => ({
  alert: (...alert: unknown[]) => state.alerts.push(alert),
}));
vi.mock("../../state/entities", () => ({
  useEnvironmentPreviewTunnelOff: () => state.tunnelOff,
  useEnvironmentServerConfig: () => ({ environment: { capabilities: state.capabilities } }),
}));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => true }));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({ data: { servers: state.servers } }),
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => state.canStop }));
vi.mock("../../state/preview", () => ({
  addOpenedBrowserTab: (...tab: unknown[]) => state.added.push(tab),
  previewEnvironment: {
    discoveredServers: () => "servers",
    open: "open",
    stopLocalServer: { permissionAtom: () => Atom.make(true) },
  },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: unknown) => async (target: { input: unknown }) => {
    state.calls.push([command === "open" ? "open" : "stop", target.input]);
    return state.answer;
  },
}));

import { ThreadServersSection } from "./ThreadServersSection";

const environmentId = EnvironmentId.make("env");
const threadId = ThreadId.make("thread");
const server = (port: number, owner: Partial<DiscoveredLocalServer>): DiscoveredLocalServer => ({
  host: "localhost",
  port,
  url: `http://localhost:${port}/`,
  processName: "node",
  pid: 100 + port,
  terminal: null,
  ...owner,
});

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.assign(state, {
    servers: [server(5173, { agent: { threadId } })],
    capabilities: { serverBrowser: true, localServerStop: true },
    tunnelOff: false,
    canStop: true,
    rows: [],
    menus: [],
    calls: [],
    added: [],
    alerts: [],
    answer: AsyncResult.success({ tabId: "tab-1" }),
  });
});

async function mount() {
  const opened: unknown[] = [];
  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      <ThreadServersSection
        environmentId={environmentId}
        threadId={threadId}
        onOpenOnDevice={(url) => opened.push(["device", url])}
        onOpenTab={(tabId) => opened.push(["tab", tabId])}
      />,
    ),
  );
  return {
    opened,
    press: () => act(async () => state.rows.at(-1)!.onPress()),
    choose: (event: string) =>
      act(async () => state.menus.at(-1)!.onPressAction({ nativeEvent: { event } })),
    actions: () => state.menus.at(-1)?.actions.map((action) => action.id),
    [Symbol.asyncDispose]: () => act(async () => root.unmount()),
  };
}

it("lists only this thread's servers, with who started each", async () => {
  state.servers = [
    server(5173, { agent: { threadId } }),
    server(8080, { terminal: { threadId, terminalId: "terminal" } }),
    server(3000, { agent: { threadId: ThreadId.make("other") } }),
    server(9000, {}),
  ];
  await using _section = await mount();
  expect(state.rows.map((row) => [row.label, row.description])).toEqual([
    ["localhost:5173", "Agent · node"],
    ["localhost:8080", "Terminal · node"],
  ]);
});

it("opens a server on this device, or in the thread's browser when the tunnel is off", async () => {
  await using section = await mount();
  await section.press();
  expect(section.opened).toEqual([["device", "http://localhost:5173/"]]);
  expect(state.calls).toEqual([]);

  state.tunnelOff = true;
  await using streamed = await mount();
  expect(streamed.actions()).toEqual(["tab", "stop"]);
  await streamed.press();
  expect(state.calls).toEqual([
    ["open", { threadId, url: "http://localhost:5173/", runtime: "server" }],
  ]);
  expect(state.added).toEqual([[{ environmentId, threadId }, { tabId: "tab-1" }]]);
  expect(streamed.opened).toEqual([["tab", "tab-1"]]);
});

it("stops a server, and says why when it can't", async () => {
  await using section = await mount();
  await section.choose("stop");
  expect(state.calls).toEqual([["stop", { pid: 5273, port: 5173 }]]);
  expect(state.alerts).toEqual([]);

  state.answer = AsyncResult.failure(Cause.fail(new Error("This server is no longer running.")));
  await section.choose("stop");
  expect(state.alerts).toEqual([["Could not stop server", "This server is no longer running."]]);
  expect(state.rows.at(-1)!.disabled).toBe(false);
});

it("offers only what this connection and server version allow", async () => {
  state.tunnelOff = true;
  state.capabilities = {};
  await using section = await mount();
  expect(section.actions()).toEqual([]);
  expect(state.rows.at(-1)!.disabled).toBe(true);
});
