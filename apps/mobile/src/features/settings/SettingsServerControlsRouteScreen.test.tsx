import {
  DEFAULT_SERVER_SETTINGS,
  type ModelSelection,
  type ServerSettings,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { Children, mocks } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => children,
  mocks: {
    branchNaming: { onChange: (_patch: ServerSettingsPatch) => {} },
    snoozeOptions: {
      mixed: false,
      disabled: false,
      footer: "",
      onChange: (_options: NonNullable<ServerSettingsPatch["snoozePresets"]>) => {},
    },
    updateSettings: vi.fn(),
    alert: vi.fn(),
    targets: [] as ReturnType<typeof environment>[],
    readOnly: new Set<string>(),
    projectSelected: false,
  },
}));

vi.mock("react-native", () => ({
  View: Children,
  Alert: { alert: mocks.alert },
  Pressable: ({
    children,
    disabled,
    onPress,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    disabled?: boolean;
    onPress: () => void;
    accessibilityLabel?: string;
  }) => (
    <button disabled={disabled} onClick={onPress} aria-label={accessibilityLabel}>
      {children}
    </button>
  ),
}));
vi.mock("../../state/presentation", () => ({
  environmentPresentations: { providersByEnvironmentAtom: "providers" },
}));
vi.mock("../threads/ThreadSettingsSheet", () => ({ ThreadSettingsPickerScreen: () => null }));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: unknown) => (atom === "providers" ? new Map() : AsyncResult.success({})),
  useAtomSet: () => () => {},
}));
vi.mock("../../state/preferences", () => ({
  mobilePreferencesAtom: {},
  saveMobilePreferences: {},
}));
vi.mock("./components/AutoSettleDaysField", () => ({ AutoSettleDaysField: () => null }));
vi.mock("./components/IssueTrackerSection", () => ({ IssueTrackerSection: () => null }));
vi.mock("./components/SourceControlProvidersSection", () => ({
  SourceControlProvidersSection: () => null,
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({}) }));
vi.mock("../../state/session", () => ({
  readEnvironmentScope: () => true,
  useEnvironmentsWithScope: () =>
    new Set(
      mocks.targets
        .map((target) => target.environmentId)
        .filter((environmentId) => !mocks.readOnly.has(environmentId)),
    ),
}));
vi.mock("../../state/server", () => ({ serverEnvironment: { updateSettings: {} } }));
vi.mock("../../state/environments", () => ({ useEnvironments: () => ({ environments: [] }) }));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => mocks.updateSettings,
}));
vi.mock("../threads/thread-settings-options", () => ({
  RUNTIME_MODE_CHOICES: [],
  withManagedRuntimeModeLimits: (choices: readonly unknown[]) => choices,
}));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Children }));
vi.mock("../../components/ui/AppText", () => ({ AppText: Children }));
vi.mock("../../components/ui/Button", () => ({
  Button: ({
    label,
    disabled,
    onPress,
  }: {
    label: string;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button disabled={disabled} onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("./components/SettingsScreen", () => ({ SettingsScreen: Children }));
vi.mock("./components/SettingsEnvironmentFilterHeader", () => ({
  useSettingsEnvironmentMenu: () => ({
    title: "Filter",
    icon: "line.3.horizontal.decrease.circle",
    items: [],
  }),
}));
vi.mock("./components/DatabaseStorageNotice", () => ({ DatabaseStorageNotice: () => null }));
vi.mock("./components/SnoozeOptionsSection", () => ({
  SnoozeOptionsSection: (props: typeof mocks.snoozeOptions) => {
    mocks.snoozeOptions = props;
    return null;
  },
}));
vi.mock("./components/StorageCleanupSection", () => ({ StorageCleanupSection: () => null }));
vi.mock("./components/WorktreeCleanupSection", () => ({ WorktreeCleanupSection: () => null }));
vi.mock("./components/SettingsSection", () => ({ SettingsSection: Children }));
vi.mock("../../components/ui/ListChoiceRow", () => ({ ListChoiceRow: () => null }));
vi.mock("./components/SettingsSwitchRow", () => ({
  SettingsSwitchRow: ({
    label,
    value,
    disabled,
    onValueChange,
  }: {
    label: string;
    value: boolean | null;
    disabled?: boolean;
    onValueChange: (value: boolean) => void;
  }) => (
    <button
      role="switch"
      aria-checked={value ?? "mixed"}
      disabled={disabled}
      onClick={() => onValueChange(!value)}
    >
      {label}
    </button>
  ),
}));
vi.mock("./components/SettingsRow", () => ({
  SettingsRow: ({ value }: { value?: string }) => <output>{value}</output>,
}));
vi.mock("../../components/ui/Menu", () => ({ Menu: Children }));
vi.mock("../../components/ui/ListActionRow", () => ({
  ListActionRow: ({
    label,
    disabled,
    onPress,
  }: {
    label: string;
    disabled?: boolean;
    onPress: () => void;
  }) => (
    <button disabled={disabled} onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("./components/BranchNamingSettings", () => ({
  BranchNamingSettings: (props: { onChange: (patch: ServerSettingsPatch) => void }) => {
    mocks.branchNaming.onChange = props.onChange;
    return null;
  },
}));
vi.mock("./settings-environment-filter", () => ({
  useSettingsEnvironmentFilter: () => ({
    selectedTargets: mocks.targets,
    projectGroups: [
      {
        key: "project",
        label: "Project",
        members: mocks.targets.map((target) => ({
          project: { environmentId: target.environmentId, id: "project" },
        })),
      },
    ],
    selectedProjectKey: mocks.projectSelected ? "project" : null,
  }),
}));

import {
  SettingsThreadsRouteScreen,
  SettingsWorktreesRouteScreen,
} from "./SettingsServerControlsRouteScreen";

function environment(environmentId: string, label: string, settings: Partial<ServerSettings> = {}) {
  return {
    environmentId,
    label,
    connection: { phase: "connected" },
    serverConfig: {
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        defaultAutoPull: false,
        sidebarAutoSettleOnMerge: false,
        ...settings,
      },
      environment: {
        capabilities: {
          projectSettingsOverrides: true,
          threadAutoSettlement: true,
          threadAutoSettlementScope: true,
        },
      },
    },
  };
}

const codex = (model: string) => ({ instanceId: "codex", model }) as ModelSelection;

let root: Root;
let container: HTMLDivElement;

const button = (label: string) =>
  [...container.querySelectorAll("button")].find((entry) => entry.textContent === label);

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  root = createRoot(container);
  mocks.targets = [environment("local", "Local")];
  mocks.projectSelected = false;
  mocks.readOnly = new Set();
  mocks.alert.mockReset();
  mocks.updateSettings.mockReset();
  mocks.updateSettings.mockResolvedValue(AsyncResult.success(undefined));
});

afterEach(() => {
  act(() => root.unmount());
});

describe("SettingsServerControlsRouteScreen", () => {
  it("saves snooze options to every selected environment and compares them by value", async () => {
    mocks.targets = [environment("local", "Local"), environment("remote", "Remote")];
    const [local, remote] = mocks.targets;
    local!.serverConfig.settings.snoozePresets = [{ kind: "after", minutes: 60 }];
    remote!.serverConfig.settings.snoozePresets = [{ kind: "after", minutes: 60 }];
    act(() => root.render(<SettingsThreadsRouteScreen />));
    expect(mocks.snoozeOptions).toMatchObject({ mixed: false, disabled: false });

    const snoozePresets = [{ kind: "after", minutes: 5 }] as const;
    await act(async () => mocks.snoozeOptions.onChange(snoozePresets));
    expect(mocks.updateSettings.mock.calls.map(([write]) => write)).toEqual(
      ["local", "remote"].map((environmentId) => ({
        environmentId,
        input: { patch: { snoozePresets } },
      })),
    );

    remote!.serverConfig.settings.snoozePresets = [];
    mocks.targets = [local!, remote!];
    act(() => root.render(<SettingsThreadsRouteScreen key="mixed" />));
    expect(mocks.snoozeOptions.mixed).toBe(true);
  });

  it("keeps the phone's own swipe actions reachable with no environment connected", () => {
    mocks.targets = [];
    act(() => root.render(<SettingsThreadsRouteScreen />));

    expect([...container.querySelectorAll("output")].map((row) => row.textContent)).toEqual([
      "Settle",
      "Snooze",
    ]);
  });

  it("does not edit snooze options for one project, since projects have none", () => {
    mocks.projectSelected = true;
    act(() => root.render(<SettingsThreadsRouteScreen />));
    expect(mocks.snoozeOptions).toMatchObject({
      disabled: true,
      footer: "Environment-wide setting. Select All projects to change it.",
    });
  });

  it("sends a draft saved during a pending write once that write settles", async () => {
    const pending = Promise.withResolvers<AsyncResult.Success<void>>();
    mocks.updateSettings.mockReturnValueOnce(pending.promise);
    act(() => root.render(<SettingsWorktreesRouteScreen />));

    act(() => mocks.branchNaming.onChange({ branchNamingMode: "custom" }));
    act(() => mocks.branchNaming.onChange({ branchNameInstructions: "Use issue IDs." }));
    expect(mocks.updateSettings).toHaveBeenCalledOnce();

    await act(async () => pending.resolve(AsyncResult.success(undefined)));

    expect(mocks.updateSettings).toHaveBeenCalledTimes(2);
    expect(mocks.updateSettings).toHaveBeenLastCalledWith({
      environmentId: "local",
      input: {
        patch: { branchNamingMode: "custom", branchNameInstructions: "Use issue IDs." },
      },
    });
  });

  it("holds auto-settle changes until a pending project override write settles", async () => {
    mocks.projectSelected = true;
    const pending = Promise.withResolvers<AsyncResult.Success<void>>();
    mocks.updateSettings.mockReturnValueOnce(pending.promise);
    act(() => root.render(<SettingsThreadsRouteScreen />));
    const toggle = (label: string) =>
      [...container.querySelectorAll<HTMLButtonElement>('[role="switch"]')].find(
        (button) => button.textContent === label,
      )!;

    act(() => toggle("Agent browser access").click());
    act(() => toggle("Auto-settle merged threads").click());

    // Both rewrite the whole project override, so a second write planned now would drop the first.
    expect(mocks.updateSettings).toHaveBeenCalledOnce();
    await act(async () => pending.resolve(AsyncResult.success(undefined)));
  });

  it("disables auto-settle when a selected environment cannot save settings", () => {
    const remote = environment("remote", "Remote");
    // Auto-settle rows skip a server without auto-settlement, but the page still saves to it.
    remote.serverConfig.environment.capabilities.threadAutoSettlement = false;
    mocks.targets = [environment("local", "Local"), remote];
    mocks.readOnly = new Set(["remote"]);
    act(() => root.render(<SettingsThreadsRouteScreen />));

    const autoSettle = [...container.querySelectorAll<HTMLButtonElement>('[role="switch"]')].find(
      (button) => button.textContent === "Auto-settle merged threads",
    )!;
    expect(autoSettle.disabled).toBe(true);
  });

  it("saves Keep threads with a PR to every selected environment", async () => {
    mocks.targets = [environment("local", "Local"), environment("remote", "Remote")];
    act(() => root.render(<SettingsThreadsRouteScreen />));

    await act(async () => button("Keep threads with a PR")!.click());

    expect(mocks.updateSettings.mock.calls.map(([write]) => write)).toEqual(
      ["local", "remote"].map((environmentId) => ({
        environmentId,
        input: { patch: { sidebarAutoSettleKeepPullRequests: true } },
      })),
    );
  });

  it("hides Keep threads with a PR when a selected environment cannot apply it", () => {
    const older = environment("older", "Older");
    older.serverConfig.environment.capabilities.threadAutoSettlementScope = false;
    mocks.targets = [environment("local", "Local"), older];
    act(() => root.render(<SettingsThreadsRouteScreen />));

    expect(button("Auto-settle merged threads")).toBeDefined();
    expect(button("Keep threads with a PR")).toBeUndefined();
  });

  it("returns every selected environment to an automatic default model", async () => {
    mocks.targets = [
      environment("local", "Local", { defaultModelSelection: codex("large") }),
      environment("remote", "Remote", { defaultModelSelection: codex("small") }),
    ];
    act(() => root.render(<SettingsThreadsRouteScreen />));
    expect(container.querySelector("output")!.textContent).toBe("Mixed");

    await act(async () => button("Choose the model automatically")!.click());

    expect(mocks.updateSettings.mock.calls.map(([write]) => write)).toEqual(
      ["local", "remote"].map((environmentId) => ({
        environmentId,
        input: { patch: { defaultModelSelection: null } },
      })),
    );
  });

  it("keeps an automatic model as the project's own choice until its overrides are cleared", async () => {
    const overrides = { project: { defaultRuntimeMode: "full-access" } };
    mocks.projectSelected = true;
    mocks.targets = [
      environment("local", "Local", {
        defaultModelSelection: codex("large"),
        fallbackModelSelection: codex("small"),
        projectSettingsOverrides: overrides as ServerSettings["projectSettingsOverrides"],
      }),
    ];
    act(() => root.render(<SettingsThreadsRouteScreen />));
    // The inherited model shows, and a project has no fallback model of its own.
    expect(container.querySelector("output")!.textContent).toBe("large");
    expect(button("Remove fallback model")).toBeUndefined();

    await act(async () => button("Choose the model automatically")!.click());

    expect(mocks.updateSettings).toHaveBeenCalledExactlyOnceWith({
      environmentId: "local",
      input: {
        patch: {
          projectSettingsOverrides: {
            project: { defaultRuntimeMode: "full-access", defaultModelSelection: null },
          },
        },
      },
    });
  });

  it("does not let a read-only session change the models or the pull request rule", () => {
    mocks.readOnly = new Set(["local"]);
    mocks.targets = [
      environment("local", "Local", {
        defaultModelSelection: codex("large"),
        fallbackModelSelection: codex("small"),
      }),
    ];
    act(() => root.render(<SettingsThreadsRouteScreen />));

    for (const label of [
      "Choose the model automatically",
      "Remove fallback model",
      "Keep threads with a PR",
    ]) {
      expect(button(label)!.disabled).toBe(true);
    }
  });
});
