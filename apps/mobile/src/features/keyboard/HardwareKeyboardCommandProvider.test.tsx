import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

const native = vi.hoisted(() => ({
  threadFind: true,
  enabledCommands: [] as ReadonlyArray<string>,
  onCommand: (_command: string): void => {},
  navigation: {
    canGoBack: () => true,
    goBack: () => {},
    navigate: () => {},
    dispatch: () => {},
  },
}));

vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("@react-navigation/native", () => ({
  StackActions: {},
  useNavigation: () => native.navigation,
}));
vi.mock("../../native/T3KeyboardCommands", () => ({
  T3KeyboardCommands: (props: {
    enabledCommands: ReadonlyArray<string>;
    onCommand: (command: string) => void;
    children?: ReactNode;
  }) => {
    native.enabledCommands = props.enabledCommands;
    native.onCommand = props.onCommand;
    return props.children;
  },
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    configValueAtom: () => Atom.make({ threadFind: native.threadFind }).pipe(Atom.keepAlive),
  },
}));
vi.mock("../../state/entities", () => ({ useThreadShell: () => null }));
vi.mock("../../lib/copyThreadReference", () => ({ copyThreadReference: () => {} }));
vi.mock("../threads/GitActionProgressOverlay", () => ({ GitActionProgressOverlay: () => null }));
vi.mock("../layout/workspace/workspace-selection-store", () => ({}));
vi.mock("../layout/workspace/workspace-detail-selection", () => ({}));
vi.mock("./CommandPalette", () => ({ CommandPalette: () => null }));

import { scopedThreadKey } from "../../lib/scopedEntities";
import { appAtomRegistry } from "../../state/atom-registry";
import { closeThreadFind, threadFindAtom } from "../threads/threadFind";
import { HardwareKeyboardCommandProvider } from "./HardwareKeyboardCommandProvider";
import { useHardwareKeyboardCommand } from "./hardwareKeyboardCommands";

const threadKey = scopedThreadKey(EnvironmentId.make("environment"), ThreadId.make("thread"));

function setup(pathname: string, options: { readonly threadFind?: boolean } = {}) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  native.threadFind = options.threadFind ?? true;
  const focusListSearch = vi.fn();
  /** The thread list beside or beneath the thread, whose search takes the same shortcut. */
  function List() {
    useHardwareKeyboardCommand("focusSearch", focusListSearch);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() =>
    root.render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <HardwareKeyboardCommandProvider pathname={pathname}>
          <List />
        </HardwareKeyboardCommandProvider>
      </RegistryContext.Provider>,
    ),
  );
  return {
    focusListSearch,
    pressFind: () => act(() => native.onCommand("focusSearch")),
    [Symbol.dispose]: () => act(() => root.unmount()),
  };
}

afterEach(() => closeThreadFind(threadKey));

it("opens find in the thread on screen, ahead of the list's search", () => {
  using keyboard = setup("/threads/environment/thread");
  expect(native.enabledCommands).toContain("focusSearch");
  keyboard.pressFind();
  expect(appAtomRegistry.get(threadFindAtom)?.threadKey).toBe(threadKey);
  expect(keyboard.focusListSearch).not.toHaveBeenCalled();
});

it.each([
  ["the thread list", "/", true],
  ["a page over the thread", "/threads/environment/thread/files", true],
  ["a server without thread search", "/threads/environment/thread", false],
])("leaves the shortcut to list search on %s", (_name, pathname, threadFind) => {
  using keyboard = setup(pathname, { threadFind });
  keyboard.pressFind();
  expect(appAtomRegistry.get(threadFindAtom)).toBeNull();
  expect(keyboard.focusListSearch).toHaveBeenCalledOnce();
});
