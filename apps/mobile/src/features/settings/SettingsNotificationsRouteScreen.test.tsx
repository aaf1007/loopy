import { RegistryContext } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import type { Preferences } from "../../persistence/mobile-preferences";

const { Children, mocks } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => children,
  mocks: {
    alert: vi.fn(),
    updateRegistration: vi.fn(),
    setLiveActivities: vi.fn(),
    stored: {} as Preferences,
  },
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  Linking: { openSettings: vi.fn() },
}));
vi.mock("expo-secure-store", () => ({ getItemAsync: vi.fn(), setItemAsync: vi.fn() }));
vi.mock("expo-notifications", () => ({
  getPermissionsAsync: () => Promise.resolve({ granted: true }),
}));
vi.mock("@clerk/expo", () => ({
  useAuth: () => ({ getToken: async () => "token", isLoaded: true, isSignedIn: true }),
}));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({}) }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("../../components/ui/Dialog", () => ({ alert: mocks.alert }));
vi.mock("../../components/ui/AppText", () => ({ AppText: Children }));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Children }));
vi.mock("./components/SettingsScreen", () => ({ SettingsScreen: Children }));
vi.mock("./components/SettingsSection", () => ({ SettingsSection: Children }));
vi.mock("./components/SettingsRow", () => ({ SettingsRow: () => null }));
vi.mock("./components/SettingsSwitchRow", () => ({
  SettingsSwitchRow: (props: {
    label: string;
    value: boolean;
    disabled?: boolean;
    onValueChange: (value: boolean) => void;
  }) => (
    <button
      role="switch"
      aria-checked={props.value}
      disabled={props.disabled}
      onClick={() => props.onValueChange(!props.value)}
    >
      {props.label}
    </button>
  ),
}));
vi.mock("../../lib/permissionStatusAtom", async () => {
  const { Atom } = await import("effect/reactivity");
  return { makePermissionStatusAtom: () => Atom.make("enabled") };
});
vi.mock("../../lib/runtime", async () => {
  const Effect = await import("effect/Effect");
  const Layer = await import("effect/Layer");
  const { MobilePreferencesStore } = await import("../../persistence/mobile-preferences");
  return {
    runtime: { runPromiseExit: Effect.runPromiseExit },
    layer: Layer.succeed(MobilePreferencesStore, {
      load: Effect.sync(() => mocks.stored),
      savePatch: (patch: Preferences) =>
        Effect.sync(() => (mocks.stored = { ...mocks.stored, ...patch })),
      update: () => Effect.die("unexpected"),
    } as never),
  };
});
vi.mock("../../state/atom-registry", async () => {
  const { AtomRegistry } = await import("effect/reactivity");
  return { appAtomRegistry: AtomRegistry.make() };
});
vi.mock("../../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("@t3tools/client-runtime/state/runtime", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createEnvironmentCommand: () => ({}),
}));
vi.mock("../../state/session", () => ({ readEnvironmentScope: () => true }));
vi.mock("../../state/server", () => ({ serverEnvironment: {} }));
vi.mock("../../state/use-remote-environment-registry", () => ({
  useSavedRemoteConnections: () => ({ savedConnectionsById: {} }),
}));
vi.mock("../agent-awareness/capabilities", () => ({ supportsAgentAwarenessPush: () => true }));
vi.mock("../agent-awareness/androidNotifications", () => ({
  supportsAndroidLiveUpdateSettings: () => false,
}));
vi.mock("../agent-awareness/notificationPermissions", () => ({}));
vi.mock("../agent-awareness/liveActivityPreferences", async () => {
  const Schema = await import("effect/Schema");
  return {
    LiveActivityEnvironmentUpdateError: Schema.Never,
    setLiveActivityUpdatesEnabled: mocks.setLiveActivities,
  };
});
vi.mock("../agent-awareness/remoteRegistration", () => ({
  agentAwarenessNotificationsReady: () => true,
  getAgentAwarenessRegistrationStatus: () => "registered",
  subscribeAgentAwarenessRegistrationStatus: () => () => {},
  updateAgentAwarenessRegistrationPreferences: mocks.updateRegistration,
}));
vi.mock("../cloud/linkEnvironment", async () => {
  const Schema = await import("effect/Schema");
  return {
    CloudEnvironmentLinkError: Schema.Never,
    linkEnvironmentToCloudWithPreference: undefined,
    updateLinkedEnvironmentLiveActivityPreference: undefined,
  };
});
vi.mock("../cloud/managedRelayState", () => ({ refreshManagedRelayEnvironments: vi.fn() }));
vi.mock("../cloud/publicConfig", () => ({
  hasCloudPublicConfig: () => true,
  resolveRelayClerkTokenOptions: () => ({}),
}));

import { runtime } from "../../lib/runtime";
import { appAtomRegistry } from "../../state/atom-registry";
import { saveMobilePreferences } from "../../state/preferences";
import { SettingsNotificationsRouteScreen } from "./SettingsNotificationsRouteScreen";

class RelayRefused extends Schema.TaggedError<RelayRefused>()("RelayRefused", {
  message: Schema.String,
}) {}

const container = document.createElement("div");
let root: Root;

const toggle = (label: string) =>
  [...container.querySelectorAll<HTMLButtonElement>('[role="switch"]')].find(
    (button) => button.textContent === label,
  )!;
const ALERTS = ["Completions", "Failures", "Approval requests", "Input requests"];
const isOn = (label: string) => toggle(label).getAttribute("aria-checked") === "true";

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.resetAllMocks();
  mocks.updateRegistration.mockReturnValue(Effect.void);
  await runtime.runPromiseExit(
    saveMobilePreferences.run(appAtomRegistry, {
      notifyOnApproval: true,
      notifyOnInput: true,
      notifyOnCompletion: true,
      notifyOnFailure: true,
    }),
  );
  root = createRoot(container);
  await act(async () =>
    root.render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <SettingsNotificationsRouteScreen />
      </RegistryContext.Provider>,
    ),
  );
});

afterEach(() => {
  act(() => root.unmount());
});

it("mutes one kind of alert, holding other changes until the relay has it", async () => {
  expect(ALERTS.map(isOn)).toEqual([true, true, true, true]);
  const registered = Promise.withResolvers<void>();
  mocks.updateRegistration.mockReturnValueOnce(Effect.promise(() => registered.promise));

  await act(async () => {
    toggle("Completions").click();
    toggle("Failures").click();
  });

  expect(mocks.stored).toMatchObject({ notifyOnCompletion: false, notifyOnFailure: true });
  expect(mocks.updateRegistration.mock.calls).toEqual([[{ notifyOnCompletion: false }]]);
  expect([...ALERTS, "Live Activity Updates"].map((label) => toggle(label).disabled)).toEqual([
    true,
    true,
    true,
    true,
    true,
  ]);

  await act(async () => registered.resolve());
  await act(async () => toggle("Approval requests").click());
  expect(mocks.updateRegistration).toHaveBeenLastCalledWith({ notifyOnApproval: false });
  expect(ALERTS.map(isOn)).toEqual([false, true, false, true]);
  expect(mocks.alert).not.toHaveBeenCalled();
});

it("turns an alert back on and says why when the relay refuses the change", async () => {
  mocks.updateRegistration.mockReturnValueOnce(
    Effect.fail(new RelayRefused({ message: "Relay unavailable" })),
  );

  await act(async () => toggle("Input requests").click());

  expect(isOn("Input requests")).toBe(true);
  expect(mocks.stored.notifyOnInput).toBe(true);
  expect(mocks.alert).toHaveBeenCalledWith("Could not save settings", "Relay unavailable");
  expect(toggle("Input requests").disabled).toBe(false);
});

it("holds alert changes while the Live Activity setting is saving", async () => {
  const saved = Promise.withResolvers<boolean>();
  mocks.setLiveActivities.mockReturnValueOnce(Effect.promise(() => saved.promise));

  await act(async () => toggle("Live Activity Updates").click());
  expect(ALERTS.map((label) => toggle(label).disabled)).toEqual([true, true, true, true]);

  await act(async () => saved.resolve(false));
  expect(ALERTS.map((label) => toggle(label).disabled)).toEqual([false, false, false, false]);
});
