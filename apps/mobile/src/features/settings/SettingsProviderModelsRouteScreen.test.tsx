import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProviderInstanceId,
  type ManagedPolicySummary,
  type ServerSettings,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { applyServerSettingsPatch } from "@t3tools/shared/serverSettings";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { Children, mocks } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => children,
  mocks: {
    save: vi.fn(),
    alert: vi.fn(),
    settings: undefined as unknown as ServerSettings,
    policy: undefined as ManagedPolicySummary | undefined,
    phoneFavorites: [] as ReadonlyArray<{ provider: string; model: string }>,
    canWrite: true,
    connected: true,
  },
}));

vi.mock("react-native", () => ({ Platform: { OS: "ios" }, View: Children }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("expo-haptics", () => ({ selectionAsync: async () => {} }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: (read: () => unknown) => read() }));
vi.mock("@legendapp/list/react-native", () => ({
  LegendList: ({
    data,
    renderItem,
    ListHeaderComponent,
  }: {
    data: ReadonlyArray<{ key: string }>;
    renderItem: (input: { item: unknown }) => ReactNode;
    ListHeaderComponent: ReactNode;
  }) => (
    <>
      {ListHeaderComponent}
      {data.map((item) => (
        <div key={item.key}>{renderItem({ item })}</div>
      ))}
    </>
  ),
}));
vi.mock("../../native/NativeScrollViewMarker", () => ({ NativeScrollView: Children }));
vi.mock("../../components/ui/AppText", () => ({ AppText: Children }));
vi.mock("../../components/ui/Dialog", () => ({ alert: mocks.alert }));
vi.mock("../../components/ui/ScreenScrollView", async () => {
  const { createContext } = await import("react");
  return {
    ScreenScrollViewBottomInset: createContext(0),
    ScreenScrollViewSurface: createContext(undefined),
  };
});
vi.mock("../../components/ui/useBarInset", () => ({ useSearchToolbarInset: () => 0 }));
vi.mock("../../components/ui/Button", () => ({
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button aria-label={label} onClick={onPress} />
  ),
}));
vi.mock("../../components/ui/IconButton", () => ({
  IconButton: (props: { accessibilityLabel: string; disabled: boolean; onPress: () => void }) => (
    <button
      aria-label={props.accessibilityLabel}
      disabled={props.disabled}
      onClick={props.onPress}
    />
  ),
}));
vi.mock("../../components/ui/ThemedSwitch", () => ({
  ThemedSwitch: (props: {
    accessibilityLabel: string;
    disabled: boolean;
    value: boolean;
    onValueChange: (value: boolean) => void;
  }) => (
    <button
      role="switch"
      aria-label={props.accessibilityLabel}
      aria-checked={props.value}
      disabled={props.disabled}
      onClick={() => props.onValueChange(!props.value)}
    />
  ),
}));
vi.mock("./components/SettingsScreen", () => ({ SettingsScreen: Children }));
vi.mock("../../state/atom-registry", () => ({
  appAtomRegistry: { get: (read: () => unknown) => read() },
}));
vi.mock("../../state/preferences", () => ({
  mobilePreferencesAtom: () => AsyncResult.success({ modelFavorites: mocks.phoneFavorites }),
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: { settingsValueAtom: () => () => mocks.settings },
}));
vi.mock("../../state/presentation", () => ({
  environmentPresentations: {
    providersByEnvironmentAtom: () =>
      new Map([
        [
          "local",
          [
            {
              instanceId: "codex",
              driver: "codex",
              models: ["astra", "luna", "sol"].map((slug) => ({
                slug,
                name: slug,
                isCustom: false,
                capabilities: null,
              })),
            },
          ],
        ],
      ]),
  },
}));
vi.mock("../../state/environments", () => ({
  useEnvironments: () => ({
    environments: [
      {
        environmentId: "local",
        label: "Laptop",
        connection: { phase: mocks.connected ? "connected" : "disconnected" },
        serverConfig: { managedPolicy: mocks.policy },
      },
    ],
  }),
}));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => mocks.canWrite }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => mocks.save }));

import { SettingsProviderModelsRouteScreen } from "./SettingsProviderModelsRouteScreen";

const environmentId = EnvironmentId.make("local");
const provider = ProviderInstanceId.make("codex");

let root: Root;
let container: HTMLDivElement;

const render = () =>
  act(() =>
    root.render(
      <SettingsProviderModelsRouteScreen
        route={{ params: { environmentId, instanceId: provider } } as never}
      />,
    ),
  );
const control = (label: string) =>
  container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const press = (label: string) => act(async () => control(label).click());
const shown = (model: string) =>
  control(`Show ${model} in the model picker`).getAttribute("aria-checked") === "true";
const rows = () =>
  [...container.querySelectorAll<HTMLButtonElement>('button[aria-label$=" up"]')].map(
    (button) => button.ariaLabel?.split(" ")[1] ?? button.getAttribute("aria-label")!.split(" ")[1],
  );
const patches = () =>
  mocks.save.mock.calls.map(
    ([call]) => (call as { input: { patch: ServerSettingsPatch } }).input.patch,
  );

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  root = createRoot(container);
  mocks.settings = { ...DEFAULT_SERVER_SETTINGS, favorites: [], providerModelPreferences: {} };
  mocks.policy = undefined;
  mocks.phoneFavorites = [];
  mocks.canWrite = true;
  mocks.connected = true;
  mocks.alert.mockReset();
  mocks.save.mockReset();
  mocks.save.mockImplementation(async (call: { input: { patch: ServerSettingsPatch } }) =>
    AsyncResult.success(applyServerSettingsPatch(mocks.settings, call.input.patch)),
  );
});

afterEach(() => {
  act(() => root.unmount());
});

describe("provider model list", () => {
  it("hides a model without moving its row, and keeps it hidden until the server reports it", async () => {
    render();
    await press("Show luna in the model picker");

    expect(patches()).toEqual([{ setModelsHidden: [{ provider, model: "luna", hidden: true }] }]);
    expect(mocks.save.mock.calls[0]![0]).toMatchObject({ environmentId });
    expect(shown("luna")).toBe(false);
    expect(
      [...container.querySelectorAll('[role="switch"]')].map((row) =>
        row.getAttribute("aria-label"),
      ),
    ).toEqual(["astra", "luna", "sol"].map((model) => `Show ${model} in the model picker`));
  });

  it("builds a second move on the first before either is saved", async () => {
    mocks.save.mockReturnValue(new Promise(() => {}));
    render();
    await press("Reorder");
    await press("Move sol up");
    await press("Move sol up");

    expect(rows()).toEqual(["sol", "astra", "luna"]);
    expect(patches().map((patch) => patch.setProviderModelOrder?.modelOrder)).toEqual([
      ["astra", "sol", "luna"],
      ["sol", "astra", "luna"],
    ]);
  });

  it("puts the row back and says why when a save fails", async () => {
    mocks.save.mockResolvedValue(AsyncResult.failure(Cause.fail(new Error("Disk is full."))));
    render();
    await press("Reorder");
    await press("Move sol up");

    expect(rows()).toEqual(["astra", "luna", "sol"]);
    expect(mocks.alert).toHaveBeenCalledExactlyOnceWith("Could not save settings", "Disk is full.");
  });

  it("does not pretend an edit worked when an older server ignores it", async () => {
    mocks.save.mockResolvedValue(AsyncResult.success(mocks.settings));
    render();
    await press("Show luna in the model picker");

    expect(shown("luna")).toBe(true);
  });

  it("carries favorites saved only on this phone with the first edit", async () => {
    mocks.settings = { ...mocks.settings, favorites: null };
    mocks.phoneFavorites = [{ provider, model: "astra" }];
    render();
    expect(control("Remove astra from favorites")).not.toBeNull();
    await press("Add sol to favorites");

    expect(patches()).toEqual([
      {
        migrateModelPreferences: { favorites: [{ provider, model: "astra" }] },
        setModelFavorites: [{ provider, model: "sol", favorite: true }],
      },
    ]);
    expect(control("Remove astra from favorites")).not.toBeNull();
    expect(control("Remove sol from favorites")).not.toBeNull();
  });

  it.each([
    { name: "offline", star: true, visibility: true, set: () => (mocks.connected = false) },
    {
      name: "without permission",
      star: true,
      visibility: true,
      set: () => (mocks.canWrite = false),
    },
    {
      name: "with favorites locked by policy",
      star: true,
      visibility: false,
      set: () => (mocks.policy = { organization: "Example", lockedSettings: ["favorites"] }),
    },
    {
      name: "with this provider's list locked by policy",
      star: false,
      visibility: true,
      set: () =>
        (mocks.policy = {
          organization: "Example",
          lockedSettings: ["providerModelPreferences.codex.hiddenModels"],
        }),
    },
  ])("is read-only $name", ({ set, star, visibility }) => {
    set();
    render();

    expect(control("Add luna to favorites").disabled).toBe(star);
    expect(control("Show luna in the model picker").disabled).toBe(visibility);
    expect(control("Reorder") === null).toBe(visibility);
  });
});
