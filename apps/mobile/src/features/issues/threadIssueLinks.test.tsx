import {
  EnvironmentId,
  IssueTrackerKind,
  ProjectId,
  ThreadId,
  type ThreadIssueLink,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import * as Cause from "effect/Cause";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vite-plus/test";

type Row = { title: string; selected: boolean; disabled: boolean; onPress: () => void };
type MenuRow = {
  title: string;
  actions: ReadonlyArray<{ id: string }>;
  onPressAction: (event: { nativeEvent: { event: string } }) => void;
};

const state = vi.hoisted(() => ({
  threads: [] as Array<Record<string, unknown>>,
  rows: [] as Row[],
  menus: [] as MenuRow[],
  opened: [] as unknown[],
  external: [] as string[],
  calls: [] as Array<{ command: string; input: unknown }>,
  alerts: [] as Array<readonly [string, string]>,
  canLink: true,
  readsIssues: true,
  answer: null as unknown,
}));

vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("../../components/ui/AppText", () => ({ AppText: () => null }));
vi.mock("@legendapp/list/react-native", () => ({
  LegendList: (props: {
    data: unknown[];
    renderItem: (row: { item: unknown; index: number }) => ReactNode;
  }) => props.data.map((item, index) => props.renderItem({ item, index })),
}));
vi.mock("expo-haptics", () => ({ selectionAsync: async () => {} }));
vi.mock("../../native/NativeScrollViewMarker", () => ({ NativeScrollView: () => null }));
vi.mock("../../components/ui/SelectionRow", () => ({
  SelectionRow: (row: Row) => {
    state.rows.push(row);
    return null;
  },
}));
vi.mock("../../components/ui/ListRow", () => ({
  ListRow: (row: { onPress: () => void }) => {
    state.opened.push(row.onPress);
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
  alert: (title: string, message: string) => state.alerts.push([title, message]),
}));
vi.mock("../pull-requests/PullRequestSearchSheet", () => ({
  PullRequestSearchSheet: (props: { children: (list: { paddingBottom: number }) => ReactNode }) =>
    props.children({ paddingBottom: 0 }),
}));
vi.mock("../../lib/openExternalUrl", () => ({
  tryOpenExternalUrl: async (url: string) => state.external.push(url),
}));
vi.mock("../../lib/copyTextWithHaptic", () => ({ copyTextWithHaptic: () => {} }));
vi.mock("../../state/entities", () => ({
  useProjects: () => [{ environmentId: "env", id: "project", title: "Loopy" }],
  useVisibleThreadShells: () => state.threads,
  useEnvironmentServerConfig: () => ({
    environment: { capabilities: { issues: state.readsIssues } },
  }),
}));
vi.mock("../../state/queries", () => ({ useThreadSearch: () => {} }));
vi.mock("../../state/issues", () => ({ issueEnvironment: { detail: () => "detail" } }));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (query: string | null) => ({
    data:
      query === null
        ? null
        : {
            host: "github.com",
            url: "https://github.com/org/repo/issues/7",
            displayKey: "#7",
            title: "Fix the parser",
            state: { name: "Open", category: "open" },
          },
  }),
}));
vi.mock("./issuePresentation", () => ({
  issueStatus: () => ({ icon: "git.issue", label: "Open" }),
}));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => state.canLink }));
vi.mock("../../state/threads", () => ({
  threadEnvironment: { linkIssue: "link", unlinkIssue: "unlink" },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: string) => async (target: { input: unknown }) => {
    state.calls.push({ command, input: target.input });
    return state.answer;
  },
}));

import { IssueThreadsScreen } from "./IssueThreadsScreen";
import { LinkedIssuesSection } from "./LinkedIssueRows";

const link: ThreadIssueLink = {
  tracker: IssueTrackerKind.make("github"),
  host: "github.com",
  scope: "org/repo",
  key: "7",
  projectId: ProjectId.make("project"),
  url: "https://github.com/org/repo/issues/7",
  source: "agent",
  linkedAt: "2026-01-01T00:00:00Z",
  displayKey: "#7",
  title: "Old title",
};
const issueKey = { tracker: "github", host: "github.com", scope: "org/repo", key: "7" };
const thread = (id: string, updatedAt: string, issues: ReadonlyArray<ThreadIssueLink> = []) => ({
  environmentId: "env",
  id,
  projectId: "project",
  title: id,
  archivedAt: null,
  updatedAt,
  issues,
  lineage: { relationshipToParent: null },
});

async function mount(element: () => ReactNode) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.createElement("div"));
  const render = async () => {
    state.rows = [];
    state.menus = [];
    state.opened = [];
    await act(async () => root.render(element()));
  };
  await render();
  return { root, render };
}

beforeEach(() => {
  Object.assign(state, {
    calls: [],
    alerts: [],
    external: [],
    canLink: true,
    readsIssues: true,
    answer: AsyncResult.success(null),
  });
});

const screen = () => (
  <IssueThreadsScreen
    route={
      {
        params: {
          environmentId: "env",
          projectId: "project",
          tracker: "github",
          scope: "org/repo",
          issueKey: "7",
        },
      } as never
    }
  />
);
const latestRows = () => {
  const byTitle = new Map(state.rows.map((row) => [row.title, row]));
  return [...byTitle.values()];
};

it("links the tapped thread and unlinks it again without moving its row", async () => {
  state.threads = [
    thread("older", "2026-01-01"),
    thread("newer", "2026-01-02"),
    thread("linked", "2025-12-01", [link]),
  ];
  const { root, render } = await mount(screen);
  const checks = () => latestRows().map((row) => [row.title, row.selected]);
  expect(checks()).toEqual([
    ["linked", true],
    ["newer", false],
    ["older", false],
  ]);

  await act(async () => latestRows()[2]!.onPress());
  expect(state.calls).toEqual([
    {
      command: "link",
      input: {
        threadId: "older",
        ...issueKey,
        projectId: "project",
        url: link.url,
        displayKey: "#7",
        title: "Fix the parser",
        source: "manual",
      },
    },
  ]);

  state.threads = [
    thread("older", "2026-02-01", [link]),
    thread("newer", "2026-01-02"),
    thread("linked", "2025-12-01", [link]),
  ];
  await render();
  expect(checks()).toEqual([
    ["linked", true],
    ["newer", false],
    ["older", true],
  ]);
  await act(async () => latestRows()[2]!.onPress());
  expect(state.calls.at(-1)).toEqual({
    command: "unlink",
    input: { threadId: "older", ...issueKey },
  });
  await act(async () => root.unmount());
});

it("says why a link was refused and offers nothing without permission", async () => {
  state.threads = [thread("one", "2026-01-01")];
  state.answer = AsyncResult.failure(Cause.fail(new Error("Thread is archived.")));
  const refused = await mount(screen);
  await act(async () => latestRows()[0]!.onPress());
  expect(state.alerts).toEqual([["Could not link the issue", "Thread is archived."]]);
  await act(async () => refused.root.unmount());

  state.canLink = false;
  const readOnly = await mount(screen);
  expect(latestRows()[0]?.disabled).toBe(true);
  await act(async () => readOnly.root.unmount());
});

it("opens a thread's issue in the app, or on the tracker when the server cannot read it", async () => {
  const opened: unknown[] = [];
  const section = () => (
    <LinkedIssuesSection
      environmentId={EnvironmentId.make("env")}
      threadId={ThreadId.make("thread")}
      links={[link]}
      onOpen={(params) => opened.push(params)}
    />
  );
  const inApp = await mount(section);
  await act(async () => (state.opened.at(-1) as () => void)());
  expect(opened).toEqual([
    {
      environmentId: "env",
      projectId: "project",
      tracker: "github",
      host: "github.com",
      scope: "org/repo",
      issueKey: "7",
    },
  ]);
  await act(async () => state.menus.at(-1)!.onPressAction({ nativeEvent: { event: "unlink" } }));
  expect(state.calls).toEqual([{ command: "unlink", input: { threadId: "thread", ...issueKey } }]);
  await act(async () => inApp.root.unmount());

  state.readsIssues = false;
  state.canLink = false;
  const external = await mount(section);
  await act(async () => (state.opened.at(-1) as () => void)());
  expect(state.external).toEqual([link.url]);
  expect(state.menus.at(-1)!.actions.map((action) => action.id)).toEqual(["copy", "browser"]);
  await act(async () => external.root.unmount());
});
