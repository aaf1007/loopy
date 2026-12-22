import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProjectId,
  type ModelSelection,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { ThreadSettingsPickerScreen } from "../threads/ThreadSettingsSheet";

type PickerProps = ComponentProps<typeof ThreadSettingsPickerScreen>;

const mocks = vi.hoisted(() => ({
  updateSettings: vi.fn(),
  alert: vi.fn(),
  goBack: vi.fn(),
  picker: null as unknown,
  targets: [] as unknown[],
  providers: new Map<string, unknown>(),
  projectSelected: false,
}));

vi.mock("@effect/atom-react", () => ({ useAtomValue: () => mocks.providers }));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ goBack: mocks.goBack }),
  usePreventRemove: () => {},
}));
vi.mock("../threads/ThreadSettingsSheet", () => ({
  ThreadSettingsPickerScreen: (props: unknown) => {
    mocks.picker = props;
    return null;
  },
}));
vi.mock("../../components/ui/Dialog", () => ({ alert: mocks.alert }));
vi.mock("../../components/ui/AppText", () => ({ AppText: () => null }));
vi.mock("../../components/ui/ListActionRow", () => ({ ListActionRow: () => null }));
vi.mock("./components/SettingsRow", () => ({ SettingsRow: () => null }));
vi.mock("./components/SettingsScreen", () => ({ SettingsScreen: () => null }));
vi.mock("./components/SettingsSection", () => ({ SettingsSection: () => null }));
vi.mock("../../state/presentation", () => ({ environmentPresentations: {} }));
vi.mock("../../state/server", () => ({ serverEnvironment: {} }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => mocks.updateSettings }));
vi.mock("./settings-environment-filter", () => ({
  useSettingsEnvironmentFilter: () => ({
    selectedTargets: mocks.targets,
    projectGroups: [
      {
        key: "project",
        members: [{ project: { environmentId: "local", id: "project" } }],
      },
    ],
    selectedProjectKey: mocks.projectSelected ? "project" : null,
  }),
}));

import { DefaultModelPickerRouteScreen } from "./DefaultModelSettings";
import type { DefaultModelSetting } from "./defaultModels";

const PROJECT = ProjectId.make("project");

function connect(id: string, models: readonly string[], settings: Partial<ServerSettings> = {}) {
  const environmentId = EnvironmentId.make(id);
  mocks.targets.push({
    environmentId,
    label: id.toUpperCase(),
    serverConfig: { settings: { ...DEFAULT_SERVER_SETTINGS, ...settings } },
  });
  mocks.providers.set(environmentId, [
    {
      instanceId: "codex",
      driver: "codex",
      enabled: true,
      installed: true,
      auth: { status: "authenticated" },
      models: models.map((slug) => ({ slug, name: slug, isCustom: false, capabilities: null })),
    } as unknown as ServerProvider,
  ]);
}

const picker = () => mocks.picker as PickerProps;
const option = (model: string) =>
  picker()
    .providerGroups.flatMap((group) => group.models)
    .find((entry) => entry.slug === model)!;
const codex = (model: string) => ({ instanceId: "codex", model }) as ModelSelection;

let root: Root;

function open(setting: DefaultModelSetting) {
  act(() => root.render(<DefaultModelPickerRouteScreen route={{ params: { setting } }} />));
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  root = createRoot(document.createElement("div"));
  mocks.targets = [];
  mocks.providers = new Map();
  mocks.projectSelected = false;
  mocks.alert.mockReset();
  mocks.goBack.mockReset();
  mocks.updateSettings.mockReset();
  mocks.updateSettings.mockResolvedValue(AsyncResult.success(undefined));
});

afterEach(() => {
  act(() => root.unmount());
});

describe("DefaultModelPickerRouteScreen", () => {
  it.each(["defaultModelSelection", "fallbackModelSelection"] as const)(
    "saves %s to every selected environment, then closes",
    async (setting) => {
      connect("local", ["small", "large"]);
      connect("remote", ["small", "large"]);
      const pending = Promise.withResolvers<AsyncResult.Success<void>>();
      mocks.updateSettings.mockReturnValue(pending.promise);
      open(setting);

      act(() => void picker().onSelectModel(option("large")));

      expect(mocks.updateSettings.mock.calls.map(([write]) => write)).toEqual(
        ["local", "remote"].map((environmentId) => ({
          environmentId,
          input: { patch: { [setting]: codex("large") } },
        })),
      );
      expect(picker().selectedModel).toEqual(codex("large"));
      expect(mocks.goBack).not.toHaveBeenCalled();

      await act(async () => pending.resolve(AsyncResult.success(undefined)));
      expect(mocks.goBack).toHaveBeenCalledOnce();
    },
  );

  it("saves a project's model beside its other overrides", async () => {
    connect("local", ["small", "large"], {
      projectSettingsOverrides: { [PROJECT]: { defaultRuntimeMode: "full-access" } },
    });
    mocks.projectSelected = true;
    open("defaultModelSelection");

    await act(async () => void picker().onSelectModel(option("large")));

    expect(mocks.updateSettings).toHaveBeenCalledExactlyOnceWith({
      environmentId: "local",
      input: {
        patch: {
          projectSettingsOverrides: {
            [PROJECT]: {
              defaultRuntimeMode: "full-access",
              defaultModelSelection: codex("large"),
            },
          },
        },
      },
    });
  });

  it("refuses a model that one selected environment does not have", async () => {
    connect("local", ["small", "large"]);
    connect("remote", ["small"]);
    open("defaultModelSelection");

    await act(async () => void picker().onSelectModel(option("large")));

    expect(mocks.alert).toHaveBeenCalledExactlyOnceWith(
      "Default model not saved",
      expect.stringContaining("REMOTE"),
    );
    expect(mocks.updateSettings).not.toHaveBeenCalled();
    expect(mocks.goBack).not.toHaveBeenCalled();
  });

  it("says why a save failed and shows the saved model again", async () => {
    connect("local", ["small", "large"], { defaultModelSelection: codex("small") });
    mocks.updateSettings.mockResolvedValue(
      AsyncResult.failure(Cause.fail(new Error("Disk is full."))),
    );
    open("defaultModelSelection");

    await act(async () => void picker().onSelectModel(option("large")));

    expect(mocks.alert).toHaveBeenCalledExactlyOnceWith(
      "Could not save settings",
      "LOCAL: Disk is full.",
    );
    expect(picker().selectedModel).toEqual(codex("small"));
    expect(mocks.goBack).not.toHaveBeenCalled();
  });

  it("does not close as saved when the save is interrupted", async () => {
    connect("local", ["small", "large"], { defaultModelSelection: codex("small") });
    mocks.updateSettings.mockResolvedValue(AsyncResult.failure(Cause.interrupt()));
    open("defaultModelSelection");

    await act(async () => void picker().onSelectModel(option("large")));

    expect(picker().selectedModel).toEqual(codex("small"));
    expect(mocks.goBack).not.toHaveBeenCalled();
    expect(mocks.alert).not.toHaveBeenCalled();
  });
});
