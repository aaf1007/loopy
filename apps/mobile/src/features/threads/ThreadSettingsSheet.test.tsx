import {
  EnvironmentId,
  ProviderInstanceId,
  type ProviderOptionDescriptor,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { ModelOption } from "../../lib/modelOptions";

const { Children, nothing } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => children,
  nothing: () => null,
}));

vi.mock("react-native", () => ({
  View: Children,
  ScrollView: Children,
  Pressable: ({ children, onPress }: { children?: ReactNode; onPress?: () => void }) => (
    <button onClick={onPress}>{children}</button>
  ),
}));
vi.mock("react-native-reanimated", () => {
  const animation = { duration: () => animation, reduceMotion: () => animation };
  return {
    default: { View: Children },
    FadeIn: animation,
    FadeOut: animation,
    LinearTransition: animation,
    ReduceMotion: {},
    useReducedMotion: () => true,
  };
});
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("expo-haptics", () => ({ selectionAsync: async () => {} }));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({}), useRoute: () => ({}) }));
vi.mock("@effect/atom-react", async () => ({
  RegistryContext: (await import("react")).createContext({ get: () => new Map() }),
  useAtomMount: () => {},
  useAtomValue: (atom: unknown) =>
    atom === "configs" ? new Map() : AsyncResult.success({ modelFavorites: [] }),
}));
vi.mock("@legendapp/list/reanimated", () => ({
  AnimatedLegendList: <Item extends { readonly key: string }>({
    data,
    renderItem,
  }: {
    data: readonly Item[];
    renderItem: (props: { item: Item }) => ReactNode;
  }) => data.map((item) => <div key={item.key}>{renderItem({ item })}</div>),
}));
vi.mock("../../native/createV5StackNavigator", () => ({
  createV5StackNavigator: () => ({
    Navigator: ({ children }: { children: ReactNode[] }) => children[0],
    Screen: ({ component: Component }: { component: () => ReactNode }) => <Component />,
  }),
}));
vi.mock("../layout/nested-stacks", () => ({ useSheetStackOptions: () => ({}) }));
vi.mock("../../components/ui/AppBar", () => ({
  AppBar: ({
    title,
    confirm,
  }: {
    title: string;
    confirm: { label: string; onPress: () => void };
  }) => (
    <header>
      <h1>{title}</h1>
      <button onClick={confirm.onPress}>{confirm.label}</button>
    </header>
  ),
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: nothing }));
vi.mock("../../components/ui/AppText", () => ({ AppText: Children }));
vi.mock("../../components/ui/Dialog", () => ({ alert: () => {} }));
vi.mock("../../components/ui/RefreshControl", () => ({ RefreshControl: nothing }));
vi.mock("../../components/ui/ScreenContent", () => ({ ScreenContent: Children }));
vi.mock("../../components/ui/ThemedSwitch", () => ({ ThemedSwitch: nothing }));
vi.mock("../../components/ui/useBarInset", () => ({ useSearchToolbarInset: () => 0 }));
vi.mock("../../components/ProviderIcon", () => ({ ProviderIcon: nothing }));
vi.mock("../../connection/catalog", () => ({ environmentCatalog: { stateAtom: () => null } }));
vi.mock("../../lib/appState", () => ({ useReduceMotionEnabled: () => true }));
vi.mock("../../state/entities", () => ({}));
vi.mock("../../state/preferences", () => ({ mobilePreferencesAtom: "preferences" }));
vi.mock("../../state/provider-workspace-snapshot-refresh", () => ({
  providerWorkspaceSnapshotRefresh: () => null,
}));
vi.mock("../../state/query", () => ({ useEnvironmentQuery: () => ({ data: null }) }));
vi.mock("../../state/queued-run-edit", () => ({}));
vi.mock("../../state/server", () => ({
  environmentServerConfigsAtom: "configs",
  serverEnvironment: {},
}));
vi.mock("../../state/thread-model-selection", () => ({}));
vi.mock("../../state/thread-provider-switching", () => ({}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("../../state/use-composer-drafts", () => ({}));
vi.mock("../../state/use-model-option-memory", () => ({
  rememberModelOptions: () => {},
  withRememberedModelOptions: (selection: unknown) => selection,
}));
vi.mock("../../state/use-selected-thread-worktree", () => ({}));
vi.mock("../../state/use-thread-detail", () => ({}));
vi.mock("../../state/use-thread-selection", () => ({}));
vi.mock("./ChatGptSharingStatus", () => ({ ChatGptSharingStatus: nothing }));
vi.mock("./new-task-flow-provider", () => ({}));
vi.mock("./ThreadSettingsRows", () => ({
  ChoiceRow: nothing,
  ModelRow: ({ option, onPress }: { option: ModelOption; onPress: () => void }) => (
    <button onClick={onPress}>{option.label}</button>
  ),
}));

import { ThreadSettingsPickerScreen } from "./ThreadSettingsSheet";

const CODEX = ProviderInstanceId.make("codex");
const EFFORT: ProviderOptionDescriptor = {
  type: "select",
  id: "effort",
  label: "Reasoning",
  options: [{ id: "high", label: "High", isDefault: true }],
};

function model(slug: string): ModelOption {
  return {
    key: `codex:${slug}`,
    slug,
    label: slug,
    subtitle: "",
    providerKey: "codex",
    providerLabel: "Codex",
    providerDriver: "codex",
    isDefault: false,
    isLegacy: false,
    capabilities: { optionDescriptors: [EFFORT] },
    selection: { instanceId: CODEX, model: slug },
  };
}

let root: Root;
let container: HTMLDivElement;

const press = (label: string) =>
  act(() =>
    [...container.querySelectorAll("button")]
      .find((button) => button.textContent === label)!
      .click(),
  );

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
});

describe("ThreadSettingsPickerScreen", () => {
  it("picks only a model and its options when it edits no thread, and waits for the save", () => {
    const models = [model("small"), model("large")];
    const onSelectModel = vi.fn((_option: ModelOption) => false);
    const onClose = vi.fn();
    act(() =>
      root.render(
        <ThreadSettingsPickerScreen
          title="Default model"
          environmentId={EnvironmentId.make("local")}
          projectId={null}
          cwd={null}
          providerInstanceId={CODEX}
          providerGroups={[{ providerKey: "codex", providerLabel: "Codex", models }]}
          selectedModel={models[0]!.selection}
          prompt=""
          onPromptChange={() => {}}
          onSelectModel={onSelectModel}
          optionDescriptors={[EFFORT]}
          onUpdateOptionSelections={() => {}}
          onClose={onClose}
        />,
      ),
    );
    expect(container.querySelector("h1")!.textContent).toBe("Default model");
    expect(container.textContent).toContain("Reasoning");
    expect(container.textContent).not.toContain("Runtime");
    expect(container.textContent).not.toContain("Manage hidden models");

    press("large");
    press("Save");

    expect(onSelectModel.mock.calls[0]?.[0].slug).toBe("large");
    expect(onClose).not.toHaveBeenCalled();
  });
});
