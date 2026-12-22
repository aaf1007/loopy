import { EnvironmentId } from "@t3tools/contracts";
import { act, createRef, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vite-plus/test";

type Input = { query: string; useRegex: boolean; caseSensitive: boolean };

const state = vi.hoisted(() => ({
  searches: [] as unknown[],
  result: { data: null, error: null, isPending: false } as object,
  opened: [] as unknown[],
  refresh: vi.fn(),
}));

vi.mock("react-native", () => ({
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Pressable: (props: { accessibilityLabel: string; onPress: () => void }) => (
    <button type="button" onClick={props.onPress}>
      {props.accessibilityLabel}
    </button>
  ),
}));
vi.mock("@legendapp/list/react-native", () => ({
  LegendList: (props: {
    data: unknown[];
    renderItem: (row: { item: unknown }) => ReactNode;
    ListHeaderComponent: ReactNode;
    ListEmptyComponent: ReactNode;
  }) => (
    <>
      {props.ListHeaderComponent}
      {props.data.length === 0
        ? props.ListEmptyComponent
        : props.data.map((item) => props.renderItem({ item }))}
    </>
  ),
}));
vi.mock("../../native/NativeScrollViewMarker", () => ({ NativeScrollView: () => null }));
vi.mock("../../components/PierreEntryIcon", () => ({ PierreEntryIcon: () => null }));
vi.mock("../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => "Loading",
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
}));
vi.mock("../../components/ui/Button", () => ({ Button: () => null }));
vi.mock("../../components/ui/Chip", () => ({
  Chip: (props: { label: string; onPress: () => void }) => (
    <button type="button" onClick={props.onPress}>
      {props.label}
    </button>
  ),
}));
vi.mock("../../components/ui/SegmentedControl", () => ({ SegmentedControl: () => null }));
vi.mock("../../components/ui/useBarInset", () => ({
  useContentTopInset: () => 0,
  useContentBottomInset: () => 0,
}));
vi.mock("../../state/projects", () => ({
  projectContentSearch: ({ input }: { input: Input }) => input,
}));
vi.mock("../../state/queries", () => ({ useDebouncedValue: (value: unknown) => value }));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (query: Input | null) => {
    state.searches.push(query);
    return { refresh: state.refresh, ...state.result };
  },
}));

import { FileContentSearch, type FileContentSearchHandle } from "./FileContentSearch";

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  state.searches = [];
  state.opened = [];
});

async function render(query: string) {
  const container = document.createElement("div");
  const root = createRoot(container);
  const ref = createRef<FileContentSearchHandle>();
  await act(async () =>
    root.render(
      <FileContentSearch
        ref={ref}
        environmentId={EnvironmentId.make("env")}
        cwd="/repo"
        query={query}
        header={<hr />}
        onOpen={(...target) => state.opened.push(target)}
      />,
    ),
  );
  return {
    refresh: () => ref.current!.refresh(),
    text: () => container.textContent,
    press: (label: string) =>
      act(async () =>
        [...container.querySelectorAll("button")]
          .find((button) => button.textContent === label)!
          .click(),
      ),
    [Symbol.asyncDispose]: () => act(async () => root.unmount()),
  };
}

it("searches the text as typed and opens a result at its line", async () => {
  state.result = {
    data: {
      truncated: false,
      matches: [
        {
          path: "src/a.ts",
          lineNumber: 12,
          lineContent: "  return total;",
          matchRanges: [{ start: 2, end: 9 }],
        },
      ],
    },
    error: null,
    isPending: false,
  };
  await using screen = await render("return ");
  expect(state.searches.at(-1)).toMatchObject({
    cwd: "/repo",
    query: "return ",
    caseSensitive: false,
  });
  await screen.press("Line 12: return total;");
  await screen.press("src/a.ts");
  expect(state.opened).toEqual([["src/a.ts", 12], ["src/a.ts"]]);
  await screen.press("Match case");
  expect(state.searches.at(-1)).toMatchObject({ caseSensitive: true, wholeWord: false });
  screen.refresh();
  expect(state.refresh).toHaveBeenCalledOnce();
});

it("says why there is nothing to show", async () => {
  state.result = { data: { matches: [], truncated: false }, error: null, isPending: false };
  {
    await using screen = await render("nothing");
    expect(screen.text()).toContain("No results found.");
  }
  state.result = { data: null, error: "The search timed out.", isPending: false };
  {
    await using screen = await render("slow");
    expect(screen.text()).toContain("The search timed out.");
  }
  state.result = { data: null, error: null, isPending: false };
  await using screen = await render("x".repeat(300));
  expect(state.searches.at(-1)).toBeNull();
  expect(screen.text()).toContain("Search is limited to 256 characters.");
});
