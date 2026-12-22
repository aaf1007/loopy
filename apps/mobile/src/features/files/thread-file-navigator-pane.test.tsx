import { EnvironmentId } from "@t3tools/contracts";
import { act, type ReactNode, type Ref, useImperativeHandle } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const queries = vi.hoisted(() => [] as { cwd: string | null; searchQuery: string }[]);
const refreshed = vi.hoisted(() => [] as string[]);

vi.mock("@t3tools/client-runtime/state/filesystem", () => ({
  resolveFilesystemReadAccess: () => ({ canReadFiles: true, isPending: false }),
}));
vi.mock("../../state/session", () => ({ environmentSession: { sessionStateAtom: () => null } }));
vi.mock("../../state/query", () => ({ useEnvironmentQuery: () => ({ data: null, error: null }) }));
vi.mock("../../state/presentation", () => ({
  useEnvironmentPresentation: () => ({ isReady: true, presentation: null }),
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "dark" }),
}));
vi.mock("./preload-workspace-file", () => ({ preloadWorkspaceFileContents: () => {} }));
vi.mock("./FileTreeBrowser", () => ({
  FileTreeBrowser: (props: { header: ReactNode }) => props.header,
}));
vi.mock("./FileContentSearch", () => ({
  FileSearchScopeControl: (props: { onChange: (scope: string) => void }) => (
    <button type="button" onClick={() => props.onChange("contents")} />
  ),
  FileContentSearch: (props: {
    ref: Ref<{ refresh: () => void }>;
    query: string;
    onOpen: (path: string, line: number) => void;
  }) => {
    useImperativeHandle(props.ref, () => ({ refresh: () => refreshed.push("contents") }));
    return <a onClick={() => props.onOpen("src/a.ts", 7)}>{props.query}</a>;
  },
}));
vi.mock("./useFileTreeEntries", () => ({
  useFileTreeEntries: (input: { cwd: string | null; searchQuery: string }) => {
    queries.push({ cwd: input.cwd, searchQuery: input.searchQuery });
    return { refresh: () => refreshed.push("names"), selectPath: () => {} };
  },
}));
vi.mock("../../components/ui/SheetPane", () => ({
  SheetPane: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../components/ui/ScreenContent", () => ({
  ScreenContent: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../components/ui/AppBar", () => ({
  AppBar: (props: {
    search: { value: string; onChangeText: (value: string) => void };
    refresh: { onPress: () => void };
  }) => (
    <>
      <input
        value={props.search.value}
        onChange={(event) => props.search.onChangeText(event.target.value)}
      />
      <hr onClick={props.refresh.onPress} />
    </>
  ),
}));

import { ThreadFileNavigatorPane } from "./thread-file-navigator-pane";

function mountPane(onSelectFile: (path: string, line?: number) => void = () => {}) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  return {
    container,
    render: (cwd: string) =>
      act(() =>
        root.render(
          <ThreadFileNavigatorPane
            cwd={cwd}
            environmentId={EnvironmentId.make("env")}
            projectName="Files"
            selectedPath={null}
            onSelectFile={onSelectFile}
          />,
        ),
      ),
    search: (query: string) =>
      act(() => {
        const input = container.querySelector("input")!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
          input,
          query,
        );
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }),
    [Symbol.dispose]: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

it("starts unfiltered when the mounted pane switches to another workspace", () => {
  using pane = mountPane();
  pane.render("/first");
  pane.search("alpha");
  expect(queries.at(-1)).toEqual({ cwd: "/first", searchQuery: "alpha" });

  pane.render("/second");
  expect(queries.at(-1)).toEqual({ cwd: "/second", searchQuery: "" });
  expect(pane.container.querySelector("input")!.value).toBe("");
});

it("searches inside files on request and opens a result at its line", () => {
  const opened: unknown[] = [];
  using pane = mountPane((...target) => opened.push(target));
  pane.render("/repo");
  expect(pane.container.querySelector("button")).toBeNull();
  pane.search("alpha");
  act(() => pane.container.querySelector("button")!.click());
  expect(queries.at(-1)).toEqual({ cwd: "/repo", searchQuery: "" });
  const result = pane.container.querySelector("a")!;
  expect(result.textContent).toBe("alpha");
  act(() => result.click());
  expect(opened).toEqual([["src/a.ts", 7]]);

  pane.search("");
  expect(pane.container.querySelector("a")).toBeNull();
});

it("refreshes the results it is showing", () => {
  using pane = mountPane();
  const refresh = () => {
    refreshed.length = 0;
    act(() => pane.container.querySelector("hr")!.click());
    return [...refreshed];
  };
  pane.render("/repo");
  pane.search("alpha");
  expect(refresh()).toEqual(["names"]);
  act(() => pane.container.querySelector("button")!.click());
  expect(refresh()).toEqual(["contents"]);
  pane.search("");
  expect(refresh()).toEqual(["names"]);
});
