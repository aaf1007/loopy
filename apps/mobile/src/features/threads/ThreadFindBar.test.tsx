import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  EnvironmentId,
  OrchestrationV2SearchThreadError,
  ThreadId,
  type OrchestrationV2SearchThreadInput,
  type OrchestrationV2SearchThreadResult,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Atom } from "effect/reactivity";
import { act, useLayoutEffect, type ChangeEvent, type ReactNode, type Ref } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const server = vi.hoisted(() => ({
  /** Set to send the first match before the count, as the progressive search does. */
  finishCounting: null as PromiseWithResolvers<void> | null,
  /** The entry of every match, oldest first. */
  matches: [] as string[],
  failing: false,
  searches: [] as unknown[],
  atoms: new Map<string, unknown>(),
  back: null as (() => boolean) | null,
  progressive: undefined as unknown,
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Pressable: (props: {
    accessibilityLabel?: string;
    disabled?: boolean;
    onPress?: () => void;
    children?: ReactNode;
  }) => (
    <button aria-label={props.accessibilityLabel} disabled={props.disabled} onClick={props.onPress}>
      {props.children}
    </button>
  ),
  TextInput: (props: {
    ref?: Ref<HTMLInputElement>;
    value: string;
    onChangeText: (value: string) => void;
    onSubmitEditing?: () => void;
  }) => (
    <input
      ref={props.ref}
      value={props.value}
      onChange={(event: ChangeEvent<HTMLInputElement>) => props.onChangeText(event.target.value)}
      onKeyDown={(event) => event.key === "Enter" && props.onSubmitEditing?.()}
    />
  ),
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/GlassSurface", () => ({
  GlassSurface: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../components/ui/useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ scale: 1, mediumIconSize: 20 }),
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "dark" }),
}));
vi.mock("../../lib/backHandler", () => ({
  useHardwareBack: (_active: boolean, onBack: () => boolean) => {
    server.back = onBack;
  },
}));
vi.mock("../../state/server", () => ({ serverEnvironment: {} }));
vi.mock("../../state/queries", () => ({ useDebouncedValue: (value: unknown) => value }));
vi.mock("../../state/orchestration", () => ({
  orchestrationEnvironment: {
    threadFindProgressive: (target: { input: OrchestrationV2SearchThreadInput }) =>
      (server.progressive ??= Atom.make(
        Stream.fromEffect(search(target.input)).pipe(
          Stream.map((result) => ({ ...result, totalMatches: 1, activeIndex: 0, complete: false })),
          Stream.concat(
            Stream.fromEffect(
              Effect.promise(() => server.finishCounting!.promise).pipe(
                Effect.andThen(search(target.input)),
              ),
            ),
          ),
        ),
      )),
    threadFind: (target: { input: OrchestrationV2SearchThreadInput }) => {
      const key = JSON.stringify(target);
      const atom =
        server.atoms.get(key) ??
        Atom.make(
          Effect.suspend(() => {
            server.searches.push(target.input);
            return server.failing
              ? Effect.fail(new OrchestrationV2SearchThreadError({ cause: "offline" }))
              : search(target.input);
          }),
        );
      server.atoms.set(key, atom);
      return atom;
    },
  },
}));

import type { ThreadFeedEntry } from "../../lib/threadActivity";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { appAtomRegistry } from "../../state/atom-registry";
import type { ThreadFeedHistoryControls } from "./thread-feed-history";
import { closeThreadFind, openThreadFind, threadFindAtom } from "./threadFind";
import { ThreadFindBar } from "./ThreadFindBar";
import {
  finishThreadMessageJump,
  pendingThreadMessageJump,
  useThreadMessageJump,
} from "./threadMessageJump";

const ROWS = ["m1", "m2", "m3"];
const thread = {
  environmentId: EnvironmentId.make("environment"),
  threadId: ThreadId.make("thread"),
};
const threadKey = scopedThreadKey(thread.environmentId, thread.threadId);

/** Picks a match as the server does: an absolute index, or the first at or after `start`. */
function search(input: OrchestrationV2SearchThreadInput) {
  const order = ["m0", ...ROWS];
  const from = order.indexOf(input.start?.entryId ?? "m0");
  const found = server.matches.findIndex((entryId) => order.indexOf(entryId) >= from);
  const activeIndex = input.index ?? Math.max(0, found) + (input.start?.occurrence ?? 0);
  const entryId = server.matches[activeIndex];
  return Effect.succeed({
    snapshotSequence: 1,
    totalMatches: server.matches.length,
    activeIndex,
    match:
      entryId === undefined
        ? null
        : { entryId, runId: null, occurrence: activeIndex - server.matches.indexOf(entryId) },
  } satisfies OrchestrationV2SearchThreadResult);
}

const feedOf = (ids: ReadonlyArray<string>) =>
  ids.map((id) => ({ type: "message", id }) as ThreadFeedEntry);

function setup({ progressive = false } = {}) {
  const container = document.createElement("div");
  const root = createRoot(container);
  const jumps: string[] = [];
  const noInsets = { left: 0, right: 0 };
  const skills = [{ name: "review", displayName: "Review" }];
  const listRef = { current: { getState: () => ({ data: feedOf(ROWS), start: 1 }) } as never };
  /** The thread screen's part: the bar exists only while find is open, and the feed lands jumps. */
  function Screen(props: {
    feed: ReadonlyArray<ThreadFeedEntry>;
    history: ThreadFeedHistoryControls | undefined;
  }) {
    const open = useAtomValue(threadFindAtom);
    const jump = useThreadMessageJump({
      threadKey,
      feed: props.feed,
      ready: true,
      historyControls: props.history,
    });
    useLayoutEffect(() => {
      if (jump === null) return;
      jumps.push(jump);
      finishThreadMessageJump(threadKey);
    }, [jump]);
    return open ? (
      <ThreadFindBar
        thread={thread}
        progressive={progressive}
        skills={skills}
        feed={props.feed}
        listRef={listRef}
        historyControls={props.history}
        focusRequestId={open.focusRequestId}
        top={0}
        sideInsets={noInsets}
        onInputFocusChange={() => {}}
      />
    ) : null;
  }
  const render = (feed = feedOf(ROWS), history?: ThreadFeedHistoryControls) =>
    act(() =>
      root.render(
        <RegistryContext.Provider value={appAtomRegistry}>
          <Screen feed={feed} history={history} />
        </RegistryContext.Provider>,
      ),
    );
  const button = (label: string) => {
    const match = [...container.querySelectorAll("button")].find(
      (candidate) => candidate.ariaLabel === label || candidate.textContent === label,
    );
    if (!match) throw new Error(`No button ${label}`);
    return match;
  };
  return {
    container,
    jumps,
    render,
    press: (label: string) => act(async () => button(label).click()),
    type: (query: string) =>
      act(async () => {
        const input = container.querySelector("input")!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
          input,
          query,
        );
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }),
    [Symbol.dispose]: () => act(() => root.unmount()),
  };
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  Object.assign(server, {
    matches: ["m1", "m1", "m3"],
    failing: false,
    searches: [],
    atoms: new Map(),
  });
});
afterEach(() => {
  closeThreadFind(threadKey);
  finishThreadMessageJump(threadKey);
  vi.useRealTimers();
});

it("searches from the first row in view, then marks its match and moves the feed there", async () => {
  using screen = setup();
  act(() => openThreadFind(threadKey));
  screen.render();
  await screen.type(" needle ");

  expect(server.searches).toEqual([
    {
      threadId: thread.threadId,
      query: "needle",
      theme: "dark",
      skills: [{ name: "review", displayName: "Review" }],
      start: { entryId: "m2", occurrence: 0 },
    },
  ]);
  expect(screen.container.textContent).toContain("3/3");
  expect(appAtomRegistry.get(threadFindAtom)?.entryId).toBe("m3");
  expect(screen.jumps).toEqual(["m3"]);
});

it("steps through every match in both directions and wraps", async () => {
  using screen = setup();
  act(() => openThreadFind(threadKey));
  screen.render();
  await screen.type("needle");

  await screen.press("Next match");
  expect(screen.container.textContent).toContain("1/3");
  await screen.press("Next match");
  expect(screen.container.textContent).toContain("2/3");
  await screen.press("Previous match");
  await screen.press("Previous match");
  expect(screen.container.textContent).toContain("3/3");
  expect(screen.jumps).toEqual(["m3", "m1", "m1", "m1", "m3"]);
});

it("recounts streamed content at most once per 300 ms and stays on the same match", async () => {
  using screen = setup();
  act(() => openThreadFind(threadKey));
  screen.render();
  await screen.type("needle");
  // The new match is the one the first search would pick now.
  server.matches = ["m1", "m1", "m2", "m3"];

  for (let token = 0; token < 20; token += 1) {
    screen.render(feedOf(ROWS));
    await act(() => vi.advanceTimersByTimeAsync(10));
  }
  expect(server.searches).toHaveLength(1);
  await act(() => vi.advanceTimersByTimeAsync(100));

  expect(server.searches).toHaveLength(2);
  expect(screen.container.textContent).toContain("4/4");
  expect(appAtomRegistry.get(threadFindAtom)?.entryId).toBe("m3");
  expect(screen.jumps).toEqual(["m3"]);
});

it("shows the first match while the server still counts, and moves the feed once", async () => {
  using screen = setup({ progressive: true });
  server.finishCounting = Promise.withResolvers<void>();
  act(() => openThreadFind(threadKey));
  screen.render();
  await screen.type("needle");
  expect(screen.container.textContent).toContain("1/…");
  expect(
    screen.container.querySelector<HTMLButtonElement>("[aria-label='Next match']")?.disabled,
  ).toBe(true);
  expect(screen.jumps).toEqual(["m3"]);

  await act(async () => server.finishCounting!.resolve());
  expect(screen.container.textContent).toContain("3/3");
  expect(screen.jumps).toEqual(["m3"]);
});

it("searches nothing while closed, and closing drops a jump still waiting for history", async () => {
  using screen = setup();
  screen.render();
  screen.render(feedOf([...ROWS, "m4"]));
  await act(() => vi.advanceTimersByTimeAsync(1_000));
  expect(server.searches).toEqual([]);

  act(() => openThreadFind(threadKey));
  server.matches = ["m0"];
  const history = {
    hasMoreHistory: true,
    loading: false,
    error: null,
    onLoadEarlier: () => {},
    onLoadThrough: vi.fn(),
  };
  screen.render(feedOf(ROWS), history);
  await screen.type("needle");
  expect(history.onLoadThrough).toHaveBeenCalledWith("m0");
  expect(pendingThreadMessageJump(threadKey)).toBe("m0");

  await screen.press("Close find");
  expect(screen.container.innerHTML).toBe("");
  expect(pendingThreadMessageJump(threadKey)).toBeNull();
  screen.render(feedOf(["m0", ...ROWS]), history);
  await act(() => vi.advanceTimersByTimeAsync(1_000));
  expect(server.searches).toHaveLength(1);
  expect(screen.jumps).toEqual([]);
});

it("says when a match in earlier history cannot load, and Retry loads it and goes there", async () => {
  using screen = setup();
  server.matches = ["m0"];
  const onLoadThrough = vi.fn();
  const history = (state: { loading: boolean; error: string | null }) => ({
    hasMoreHistory: true,
    onLoadEarlier: () => {},
    onLoadThrough,
    ...state,
  });
  act(() => openThreadFind(threadKey));
  screen.render(feedOf(ROWS), history({ loading: false, error: null }));
  await screen.type("needle");
  screen.render(feedOf(ROWS), history({ loading: true, error: null }));
  screen.render(feedOf(ROWS), history({ loading: false, error: "Could not load history" }));
  expect(screen.container.textContent).toContain("Could not load history");
  expect(onLoadThrough).toHaveBeenCalledTimes(1);

  await screen.press("Retry");
  expect(onLoadThrough).toHaveBeenCalledTimes(2);
  screen.render(feedOf(ROWS), history({ loading: true, error: null }));
  screen.render(feedOf(["m0", ...ROWS]), history({ loading: false, error: null }));
  expect(screen.container.textContent).not.toContain("Could not load history");
  expect(screen.jumps).toEqual(["m0"]);
});

it("offers Retry after a failed search, and Android back closes find", async () => {
  using screen = setup();
  server.failing = true;
  act(() => openThreadFind(threadKey));
  screen.render();
  await screen.type("needle");
  expect(screen.container.textContent).toContain("Search failed");

  server.failing = false;
  await screen.press("Retry");
  expect(screen.container.textContent).toContain("3/3");

  act(() => void server.back?.());
  expect(appAtomRegistry.get(threadFindAtom)).toBeNull();
});
