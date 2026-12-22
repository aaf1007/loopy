import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const { Slot, config } = vi.hoisted(() => ({
  Slot: ({ children }: { children?: ReactNode }) => <>{children}</>,
  config: { threadFind: true },
}));

vi.mock("react-native", () => ({
  KeyboardAvoidingView: Slot,
  Modal: Slot,
  Pressable: Slot,
  Text: Slot,
  TextInput: () => null,
  useWindowDimensions: () => ({ width: 400, height: 800 }),
  View: Slot,
}));
vi.mock("@legendapp/list/react-native", () => ({
  LegendList: (props: {
    data: ReadonlyArray<{ key: string }>;
    renderItem: (row: { item: unknown; index: number }) => ReactNode;
  }) =>
    props.data.map((item, index) => <div key={item.key}>{props.renderItem({ item, index })}</div>),
}));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({}) }));
vi.mock("react-native-gesture-handler", () => ({ GestureHandlerRootView: Slot }));
vi.mock("../../lib/uuid", () => ({ uuidv4: () => "id" }));
vi.mock("../../components/ProjectFavicon", () => ({ ProjectFavicon: () => null }));
vi.mock("../../components/ui/GlassSurface", () => ({ GlassSurface: Slot }));
vi.mock("../../components/ui/RowPressable", () => ({
  RowPressable: (props: { onPress: () => void; children?: ReactNode }) => (
    <button onClick={props.onPress}>{props.children}</button>
  ),
}));
vi.mock("../../components/ui/AppText", () => ({ AppText: Slot }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../native/native-layout-metrics", () => ({ useNativeLayoutMetrics: () => null }));
vi.mock("../../native/T3KeyboardCommands", () => ({ T3KeyboardCommands: Slot }));
vi.mock("../../state/entities", () => ({
  useDelegatedUnderParent: () => new Map(),
  useProjects: () => [],
  useServerConfigs: () => new Map(),
  useThreadShell: () => null,
  useVisibleThreadShells: () => [],
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => () => {} }));
vi.mock("../../state/threads", () => ({ threadEnvironment: {} }));
vi.mock("../../state/server", () => {
  const denied = Atom.make(false).pipe(Atom.keepAlive);
  return {
    serverEnvironment: {
      configValueAtom: () => Atom.make({ ...config }).pipe(Atom.keepAlive),
      prepareTriage: { permissionAtom: () => denied },
    },
  };
});
vi.mock("../../state/queries", () => ({
  useThreadSearch: () => ({ matches: [], query: "", isPending: false, failed: false }),
}));
vi.mock("../../state/workspace", () => ({ useWorkspaceEnvironments: () => [] }));
vi.mock("../../state/use-remote-environment-registry", () => ({
  useSavedRemoteConnections: () => ({ savedConnectionsById: {} }),
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeVariables: {} }),
}));
vi.mock("../threads/thread-search-match", () => ({ ThreadSearchMatchExcerpt: () => null }));
vi.mock("../threads/new-task-flow-provider", () => ({ useNewTaskFlow: () => ({}) }));
vi.mock("../threads/useCanShareWithGuest", () => ({ useCanShareWithGuest: () => false }));
vi.mock("../../state/active-new-task", () => ({ useActiveNewTask: () => null }));
vi.mock("../triage/useStartTriage", () => ({ useStartTriage: () => () => {} }));
vi.mock("../pull-requests/pullRequestGlyphs", () => ({ PullRequestGlyph: {} }));
vi.mock("../settings/settings-navigation", () => ({ openSettings: () => {} }));
vi.mock("../layout/workspace/useSelectWorkspaceTab", () => ({
  useSelectWorkspaceTab: () => () => {},
}));
vi.mock("../layout/workspace/useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => () => {},
}));

import { scopedThreadKey } from "../../lib/scopedEntities";
import { appAtomRegistry } from "../../state/atom-registry";
import { closeThreadFind, threadFindAtom } from "../threads/threadFind";
import { CommandPalette } from "./CommandPalette";

const threadKey = scopedThreadKey(EnvironmentId.make("environment"), ThreadId.make("thread"));

function setup(pathname: string) {
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <CommandPalette pathname={pathname} onClose={() => {}} onCommand={() => {}} />
      </RegistryContext.Provider>,
    ),
  );
  return {
    find: () =>
      [...container.querySelectorAll("button")].find((row) =>
        row.textContent?.includes("Find in current thread"),
      ),
    [Symbol.dispose]: () => act(() => root.unmount()),
  };
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  config.threadFind = true;
});
afterEach(() => {
  closeThreadFind(threadKey);
  vi.useRealTimers();
});

it("opens find in the current thread once the palette is gone", async () => {
  using palette = setup("/threads/environment/thread");
  await act(async () => {
    palette.find()!.click();
    await vi.advanceTimersByTimeAsync(400);
  });
  expect(appAtomRegistry.get(threadFindAtom)?.threadKey).toBe(threadKey);
});

it("offers find only on a thread whose server can search it", () => {
  {
    using palette = setup("/");
    expect(palette.find()).toBeUndefined();
  }
  config.threadFind = false;
  using palette = setup("/threads/environment/thread");
  expect(palette.find()).toBeUndefined();
});
