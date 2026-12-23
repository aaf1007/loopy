import {
  AuthProvidersManageScope,
  DEFAULT_SERVER_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
  type ManagedPolicySummary,
  type ServerProvider,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { Children, mocks } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => children,
  mocks: {
    updateSettings: vi.fn(),
    alert: vi.fn(),
    targets: [] as { readonly environmentId: string }[],
    providers: new Map<string, unknown>(),
    readOnly: new Set<string>(),
    projectSelected: false,
  },
}));

vi.mock("react-native", () => ({ View: Children }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => mocks.providers }));
vi.mock("../../lib/openExternalUrl", () => ({ tryOpenExternalUrl: () => {} }));
vi.mock("../../components/ProviderIcon", () => ({ ProviderIcon: () => null }));
vi.mock("../../components/ui/Dialog", () => ({ alert: mocks.alert }));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/AppText", () => ({ AppText: Children }));
vi.mock("../../components/ui/ControlPill", () => ({ ControlPill: () => null }));
vi.mock("../../components/ui/Menu", () => ({ Menu: () => null }));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Children }));
vi.mock("../../components/ui/ListActionRow", () => ({ ListActionRow: () => null }));
vi.mock("./ProviderModelsSections", () => ({ ProviderModelsSections: () => null }));
vi.mock("./ClaudeAccounts", () => ({ AddClaudeAccount: () => null, ClaudeAccount: () => null }));
vi.mock("./components/SettingsEnvironmentFilterHeader", () => ({
  useSettingsEnvironmentMenu: () => ({}),
}));
vi.mock("./components/SettingsScreen", () => ({ SettingsScreen: Children }));
vi.mock("./components/SettingsSection", () => ({
  SettingsSection: ({
    title,
    footer,
    children,
  }: {
    title: string;
    footer?: string;
    children: ReactNode;
  }) => (
    <section aria-label={title}>
      {children}
      {footer}
    </section>
  ),
}));
vi.mock("./components/SettingsProviderRow", () => ({
  SettingsProviderRow: ({
    description,
    toggle,
  }: {
    description: string;
    toggle: {
      accessibilityLabel: string;
      value: boolean;
      disabled: boolean;
      onValueChange: (value: boolean) => void;
    };
  }) => (
    <button
      role="switch"
      aria-label={toggle.accessibilityLabel}
      aria-checked={toggle.value}
      disabled={toggle.disabled}
      onClick={() => toggle.onValueChange(!toggle.value)}
    >
      {description}
    </button>
  ),
}));
vi.mock("../../state/presentation", () => ({ environmentPresentations: {} }));
vi.mock("../../state/query", () => ({ useEnvironmentQuery: () => ({}) }));
vi.mock("../../state/server", () => ({ serverEnvironment: {} }));
vi.mock("../../state/session", () => ({
  readEnvironmentScope: (environmentId: string) => !mocks.readOnly.has(environmentId),
  useEnvironmentsWithScope: (_targets: unknown, scope: string) =>
    new Set(
      mocks.targets
        .map((target) => target.environmentId)
        .filter((id) => scope === AuthProvidersManageScope && !mocks.readOnly.has(id)),
    ),
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => mocks.updateSettings }));
vi.mock("./settings-environment-filter", () => ({
  useSettingsEnvironmentFilter: () => ({
    selectedTargets: mocks.targets,
    selectedProjectKey: mocks.projectSelected ? "project" : null,
  }),
}));

import { SettingsProviderAccountsRouteScreen } from "./SettingsProviderAccountsRouteScreen";

function connect(
  environmentId: string,
  enabled: Record<"codex" | "claudeAgent", boolean>,
  managedPolicy?: ManagedPolicySummary,
) {
  const drivers = (["codex", "claudeAgent"] as const).map((driver) => ({
    driver: ProviderDriverKind.make(driver),
    instanceId: ProviderInstanceId.make(driver),
    enabled: enabled[driver],
  }));
  const target = {
    environmentId,
    label: environmentId.toUpperCase(),
    serverConfig: {
      managedPolicy,
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        providerInstances: Object.fromEntries(
          drivers.map(({ instanceId, ...instance }) => [instanceId, instance]),
        ),
      },
    },
  };
  mocks.targets.push(target);
  mocks.providers.set(
    environmentId,
    drivers.map(
      (provider) =>
        ({
          ...provider,
          installed: true,
          status: "ready",
          auth: { status: "authenticated" },
        }) as unknown as ServerProvider,
    ),
  );
}

let root: Root;
let container: HTMLDivElement;

const render = () => act(() => root.render(<SettingsProviderAccountsRouteScreen />));
const toggle = (environment: string, provider: string) =>
  container.querySelector<HTMLButtonElement>(
    `section[aria-label="${environment}"] [aria-label="Enable ${provider}"]`,
  )!;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  root = createRoot(container);
  mocks.targets = [];
  mocks.providers = new Map();
  mocks.readOnly = new Set();
  mocks.projectSelected = false;
  mocks.alert.mockReset();
  mocks.updateSettings.mockReset();
  mocks.updateSettings.mockResolvedValue(AsyncResult.success(undefined));
});

afterEach(() => {
  act(() => root.unmount());
});

describe("provider switches", () => {
  it("turns a provider off on its own environment only, one save at a time", async () => {
    connect("local", { codex: true, claudeAgent: true });
    connect("remote", { codex: true, claudeAgent: true });
    const pending = Promise.withResolvers<AsyncResult.Success<void>>();
    mocks.updateSettings.mockReturnValue(pending.promise);
    render();

    act(() => toggle("REMOTE", "Claude").click());

    expect(mocks.updateSettings).toHaveBeenCalledExactlyOnceWith({
      environmentId: "remote",
      input: {
        patch: {},
        providerInstanceMutation: {
          operation: "upsert",
          instanceId: "claudeAgent",
          instance: { driver: "claudeAgent", enabled: false },
        },
      },
    });
    expect(toggle("REMOTE", "Codex").disabled).toBe(true);
    expect(toggle("LOCAL", "Codex").disabled).toBe(false);

    await act(async () => pending.resolve(AsyncResult.success(undefined)));
    expect(toggle("REMOTE", "Codex").disabled).toBe(false);
  });

  it("says why a save failed and keeps the saved state", async () => {
    connect("local", { codex: true, claudeAgent: false });
    mocks.updateSettings.mockResolvedValue(
      AsyncResult.failure(Cause.fail(new Error("Disk is full."))),
    );
    render();

    await act(async () => toggle("LOCAL", "Claude").click());

    expect(mocks.alert).toHaveBeenCalledExactlyOnceWith(
      "Could not save settings",
      "LOCAL: Disk is full.",
    );
    expect(toggle("LOCAL", "Claude").getAttribute("aria-checked")).toBe("false");
    expect(toggle("LOCAL", "Claude").disabled).toBe(false);
  });

  it("shows the switches of a read-only session without letting it change them", () => {
    connect("local", { codex: true, claudeAgent: false });
    connect("remote", { codex: true, claudeAgent: false });
    mocks.readOnly = new Set(["remote"]);
    render();

    expect(toggle("REMOTE", "Codex").getAttribute("aria-checked")).toBe("true");
    expect(toggle("REMOTE", "Codex").disabled).toBe(true);
    expect(toggle("LOCAL", "Codex").disabled).toBe(false);
  });

  it("sends a project selection back to all projects", () => {
    connect("local", { codex: true, claudeAgent: true });
    mocks.projectSelected = true;
    render();

    expect(toggle("LOCAL", "Codex").disabled).toBe(true);
    expect(container.textContent).toContain("Select All projects to change it.");
  });

  it("locks a provider the policy manages", () => {
    connect(
      "local",
      { codex: true, claudeAgent: true },
      { organization: "Example", lockedSettings: ["providerInstances.codex.enabled"] },
    );
    render();

    expect(toggle("LOCAL", "Codex").disabled).toBe(true);
    expect(toggle("LOCAL", "Codex").textContent).toBe("Managed by Example.");
    expect(toggle("LOCAL", "Claude").disabled).toBe(false);
  });

  it.each([
    { enabled: true, disabled: false },
    { enabled: false, disabled: true },
  ])("lets a refused provider only turn off (on: $enabled)", ({ enabled, disabled }) => {
    connect(
      "local",
      { codex: enabled, claudeAgent: true },
      {
        organization: "Example",
        lockedSettings: [],
        limits: { providers: { allowedDrivers: [ProviderDriverKind.make("claudeAgent")] } },
      },
    );
    render();

    expect(toggle("LOCAL", "Codex").disabled).toBe(disabled);
    expect(toggle("LOCAL", "Codex").textContent).toContain("does not allow the Codex provider");
  });
});
