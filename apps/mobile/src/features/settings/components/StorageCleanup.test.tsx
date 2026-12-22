import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProjectId,
  type DatabaseStorageStatus,
  type ServerSettingsPatch,
  type StorageCleanupReport,
} from "@t3tools/contracts";
import { resolveWorktreeCleanup } from "@t3tools/shared/projectSettings";
import { applyServerSettingsPatch } from "@t3tools/shared/serverSettings";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { ConfirmDialogRequest } from "../../../components/ui/Dialog.types";

type Command = (input: { environmentId: string }) => Promise<unknown>;

const state = vi.hoisted(() => ({
  permitted: new Set<string>(),
  reports: new Map<string, unknown>(),
  database: [] as { environmentId: string; status: unknown }[],
  run: vi.fn(),
  reclaim: vi.fn(),
  confirm: vi.fn(),
  alert: vi.fn(),
  copy: vi.fn(),
  navigate: vi.fn(),
}));

type RowProps = {
  label: string;
  description?: string;
  detail?: string;
  meta?: ReactNode;
  disabled?: boolean;
  loading?: boolean;
  onPress?: () => void;
};

vi.mock("react-native", () => ({
  View: (props: { children?: ReactNode; accessibilityLabel?: string }) => (
    <div aria-label={props.accessibilityLabel}>{props.children}</div>
  ),
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: state.navigate }),
}));
vi.mock("@legendapp/list/react-native", () => ({
  LegendList: (props: {
    data: readonly unknown[];
    renderItem: (entry: { item: unknown; index: number }) => ReactNode;
    keyExtractor: (item: unknown, index: number) => string;
    ListHeaderComponent?: ReactNode;
    ListFooterComponent?: ReactNode;
  }) => (
    <div>
      {props.ListHeaderComponent}
      {props.data.map((item, index) => (
        <div key={props.keyExtractor(item, index)}>{props.renderItem({ item, index })}</div>
      ))}
      {props.ListFooterComponent}
    </div>
  ),
}));
vi.mock("../../../native/NativeScrollViewMarker", () => ({ NativeScrollView: "div" }));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../../components/ui/ListRowLayout", () => ({
  ListRowLayout: (props: RowProps) => (
    <p>
      {props.label} | {props.description} | {props.detail} {props.meta}
    </p>
  ),
}));
vi.mock("../../../components/ui/ListActionRow", () => ({
  ListActionRow: (props: RowProps) => (
    <button disabled={props.disabled || props.loading} onClick={props.onPress}>
      {props.label} | {props.description} | {props.detail}
    </button>
  ),
}));
vi.mock("../../../components/ui/ListRow", () => ({
  ListRow: (props: RowProps) => (
    <button disabled={props.disabled} onClick={props.onPress}>
      {props.label} | {props.description} | {props.detail}
    </button>
  ),
}));
vi.mock("./SettingsSection", () => ({
  SettingsSection: (props: { title: string; footer?: string; children?: ReactNode }) => (
    <section aria-label={props.title}>
      {props.children}
      <footer>{props.footer}</footer>
    </section>
  ),
}));
vi.mock("./SettingsScreen", () => ({
  SettingsScreen: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock("./SettingsSwitchRow", () => ({
  SettingsSwitchRow: (props: {
    label: string;
    subtitle?: string;
    value: boolean | null;
    disabled?: boolean;
    onValueChange: (value: boolean) => void;
  }) => (
    <button
      role="switch"
      aria-label={props.label}
      aria-checked={props.value ?? "mixed"}
      disabled={props.disabled}
      onClick={() => props.onValueChange(!props.value)}
    >
      {props.subtitle}
    </button>
  ),
}));
vi.mock("../../../components/ui/Dialog", () => ({ confirm: state.confirm, alert: state.alert }));
vi.mock("../../../lib/copyTextWithHaptic", () => ({ copyTextWithHaptic: state.copy }));
vi.mock("../../../state/preferences", async () => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  return {
    mobilePreferencesAtom: Atom.make(AsyncResult.success({})),
    saveMobilePreferences: "preferences",
  };
});
vi.mock("../../../state/presentation", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    environmentPresentations: {
      presentationAtom: (id: string) => Atom.make({ entry: { target: { label: `Label ${id}` } } }),
    },
  };
});
vi.mock("../../../state/session", () => ({
  useEnvironmentsWithScope: () => state.permitted,
}));
vi.mock("../../../state/server", () => ({
  serverEnvironment: {
    runStorageCleanup: "run",
    reclaimDatabaseSpace: "reclaim",
    storageCleanupReport: ({ environmentId }: { environmentId: string }) =>
      Atom.make(() => state.reports.get(environmentId) ?? AsyncResult.success(null)),
    databaseCompactionRecommendations: () => Atom.make(() => state.database),
  },
}));
vi.mock("../../../state/use-atom-command", () => ({
  useAtomCommand: (command: string): Command =>
    command === "run" ? state.run : command === "reclaim" ? state.reclaim : vi.fn(),
}));

import { SettingsStorageCleanupRouteScreen } from "../SettingsStorageCleanupRouteScreen";
import type { SettingsTarget } from "../settings-environment-filter";
import { resolveMobileSettingsTargets } from "../settings-scoped-server";
import { DatabaseStorageNotice } from "./DatabaseStorageNotice";
import { StorageCleanupSection } from "./StorageCleanupSection";
import { WorktreeCleanupSection } from "./WorktreeCleanupSection";

function environment(
  id: string,
  patch: ServerSettingsPatch = {},
  changes: { capabilities?: object; managedPolicy?: object } = {},
) {
  return {
    environmentId: EnvironmentId.make(id),
    label: `Label ${id}`,
    serverConfig: {
      settings: applyServerSettingsPatch(DEFAULT_SERVER_SETTINGS, patch),
      environment: {
        capabilities: changes.capabilities ?? {
          storageCleanup: true,
          storageCleanupRun: true,
          settledWorktreeCleanup: true,
        },
      },
      managedPolicy: changes.managedPolicy,
    },
  } as unknown as SettingsTarget;
}

const report: StorageCleanupReport = {
  trigger: "manual",
  startedAt: "2026-12-01T10:00:00.000Z",
  finishedAt: "2026-12-01T10:01:00.000Z",
  counts: { removed: 1, kept: 1, failed: 1 },
  bytesFreed: 3 * 1024 ** 3,
  omittedCount: 2,
  entries: [
    {
      kind: "worktree",
      outcome: "failed",
      reason: "Permission denied",
      path: "/worktrees/repo/one",
      projectPath: "/code/repo",
      threadId: null,
      threadTitle: null,
      bytes: null,
      files: null,
    },
    {
      kind: "logs",
      outcome: "removed",
      reason: "Older than 8 days",
      path: null,
      projectPath: null,
      threadId: null,
      threadTitle: null,
      bytes: 2048,
      files: 3,
    },
  ],
};

let root: Root;
let container: HTMLDivElement;
const show = (node: ReactNode) => act(() => root.render(node));
const button = (label: string) =>
  [...container.querySelectorAll("button")].find((entry) =>
    (entry.getAttribute("aria-label") ?? entry.textContent)?.startsWith(label),
  )!;
const press = (label: string) => act(() => button(label).click());
const dialog = () => state.confirm.mock.lastCall![0] as ConfirmDialogRequest;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.resetAllMocks();
  container = document.createElement("div");
  root = createRoot(container);
  state.permitted = new Set(["a", "b"]);
  state.reports = new Map();
  state.database = [];
  state.run.mockResolvedValue(AsyncResult.success({ ...report, entries: [] }));
});
afterEach(() => act(() => root.unmount()));

describe("Delete now", () => {
  it("deletes nothing until confirmed, and says which local files each rule in use deletes", async () => {
    const rules = {
      ...resolveWorktreeCleanup(DEFAULT_SERVER_SETTINGS, null),
      worktreeUnchanged: true,
      worktreeKeepWhen: "tracked-changes" as const,
    };
    show(
      <StorageCleanupSection
        environments={[
          environment("a", {
            storageCleanup: { worktreeOnMerge: true },
            projectSettingsOverrides: {
              [ProjectId.make("p")]: { worktreeCleanup: { mode: "custom", rules } },
            },
          }),
        ]}
      />,
    );

    press("Delete now");
    expect(state.run).not.toHaveBeenCalled();
    expect(dialog()).toMatchObject({ confirmText: "Delete now", destructive: true });
    expect(dialog().message).toContain(
      "Uncommitted changes: Keeps edits and untracked files. Deletes ignored files, including .env.",
    );
    expect(dialog().message).toContain(
      "Edited tracked files: Deletes untracked and ignored files, including .env.",
    );

    await act(async () => dialog().onConfirm());
    expect(state.run.mock.calls).toEqual([[{ environmentId: "a", input: {} }]]);
  });

  it.each([
    [{ worktreeSettledAfterDays: 0, worktreeKeepWhen: "tracked-changes" }, true],
    [{ worktreeOnDelete: true, worktreeKeepWhen: "tracked-changes" }, true],
    // Folders without a repository are never merged, and other choices keep any that hold files.
    [{ worktreeOnMerge: true, worktreeKeepWhen: "tracked-changes" }, false],
    [{ worktreeAfterDays: 8, worktreeKeepWhen: "uncommitted-changes" }, false],
  ] as const)(
    "warns when %j can delete files nothing can bring back: %s",
    (storageCleanup, warns) => {
      show(<StorageCleanupSection environments={[environment("a", { storageCleanup })]} />);
      press("Delete now");
      expect(dialog().message?.includes("cannot be recovered")).toBe(warns);
    },
  );

  it("runs only where a rule is on and this connection may, and names just those", async () => {
    const rule = { storageCleanup: { logsAfterDays: 8 } };
    show(
      <StorageCleanupSection
        environments={[
          environment("a", rule),
          environment("b"),
          environment("c", rule),
          environment("old", rule, { capabilities: {} }),
        ]}
      />,
    );
    press("Delete now");
    expect(dialog().title).toBe("Run cleanup on Label a?");
    await act(async () => dialog().onConfirm());
    expect(state.run.mock.calls).toEqual([[{ environmentId: "a", input: {} }]]);
    expect(container.textContent).not.toContain("Label old");
  });

  it("is off without a rule, and without permission", () => {
    show(<StorageCleanupSection environments={[environment("a")]} />);
    expect(button("Delete now").disabled).toBe(true);
    expect(button("Delete now").textContent).toContain("Turn on a cleanup rule to use this.");

    state.permitted = new Set();
    show(
      <StorageCleanupSection
        environments={[environment("a", { storageCleanup: { worktreeOnDelete: true } })]}
      />,
    );
    expect(button("Delete now").disabled).toBe(true);
  });

  it("reports what could not be deleted and which environment could not run", async () => {
    const rule = { storageCleanup: { worktreeOnDelete: true } };
    state.run.mockImplementation(({ environmentId }) =>
      Promise.resolve(
        environmentId === "a"
          ? AsyncResult.success(report)
          : AsyncResult.failure(Cause.fail(new Error("Server busy"))),
      ),
    );
    show(<StorageCleanupSection environments={[environment("a", rule), environment("b", rule)]} />);
    press("Delete now");
    await act(async () => dialog().onConfirm());
    expect(state.alert).toHaveBeenCalledExactlyOnceWith(
      "Cleanup failed on Label a, Label b",
      "Label a: Permission denied\n\nLabel b: Server busy",
    );
  });
});

describe("last run", () => {
  it("shows each environment's counts and space, and opens its results", () => {
    state.reports.set("a", AsyncResult.success(report));
    show(<StorageCleanupSection environments={[environment("a"), environment("b")]} />);
    expect(button("Label a").textContent).toContain("3.0 GB recovered. 1 item couldn't be removed");
    expect(button("Label a").textContent).toContain("1 removed, 1 kept, 1 failed");
    expect(container.textContent).toContain("Cleanup hasn't run yet.");
    press("Label a");
    expect(state.navigate).toHaveBeenCalledWith("SettingsStorageCleanup", { environmentId: "a" });
  });

  it("lists every result with its reason, folder and size for a screen reader", () => {
    state.reports.set("a", AsyncResult.success(report));
    const environmentId = EnvironmentId.make("a");
    show(<SettingsStorageCleanupRouteScreen route={{ params: { environmentId } }} />);
    expect(
      [...container.querySelectorAll("div[aria-label]")].map((row) =>
        row.getAttribute("aria-label"),
      ),
    ).toEqual([
      "/worktrees/repo/one, Failed, Permission denied, Project /code/repo, Folder /worktrees/repo/one",
      "Rotated logs, 3 files · 2.0 KB, Older than 8 days",
    ]);
    expect(container.textContent).toContain("Label a: 2 more results.");
  });
});

describe("worktree cleanup rules", () => {
  const onChange = vi.fn();
  const showRules = (environments: readonly SettingsTarget[], disabled = false) =>
    show(
      <WorktreeCleanupSection
        targets={resolveMobileSettingsTargets(environments, null)}
        disabled={disabled}
        onChange={onChange}
      />,
    );

  it("changes one rule and leaves the rest of the cleanup settings alone", () => {
    showRules([environment("a", { storageCleanup: { worktreeAfterDays: 8 } })]);
    expect(button("Delete merged worktrees").getAttribute("aria-checked")).toBe("false");
    press("Delete merged worktrees");
    expect(onChange.mock.calls).toEqual([[{ storageCleanup: { worktreeOnMerge: true } }]]);
    expect(container.textContent).toContain("8 days");
    expect(container.textContent).toContain(
      "Uncommitted changes: Keeps edits and untracked files. Deletes ignored files, including .env.",
    );
  });

  it("shows a rule the environments disagree on as mixed", () => {
    showRules([
      environment("a", { storageCleanup: { worktreeOnDelete: true, worktreeAfterDays: 8 } }),
      environment("b"),
    ]);
    const checked = (label: string) => button(label).getAttribute("aria-checked");
    expect(checked("Delete worktrees with deleted threads")).toBe("mixed");
    expect(checked("Delete merged worktrees")).toBe("false");
    expect(container.textContent).toMatch(/Delete inactive worktrees[^|]*\|[^|]*\| Mixed/);
  });

  it("locks the rules a policy manages", () => {
    showRules([
      environment(
        "a",
        {},
        { capabilities: { storageCleanup: true }, managedPolicy: locked("worktreeCleanup") },
      ),
    ]);
    expect(button("Delete merged worktrees").disabled).toBe(true);
    expect(button("Delete merged worktrees").textContent).toContain("Managed by Example Corp.");

    showRules([environment("a", {}, { managedPolicy: locked("storageCleanup.worktreeOnMerge") })]);
    expect(button("Delete merged worktrees").disabled).toBe(true);
    expect(button("Delete unchanged worktrees").disabled).toBe(false);
  });

  it("offers no rules when a selected environment is too old for them", () => {
    showRules([environment("a"), environment("old", {}, { capabilities: {} })]);
    expect(container.querySelector('[role="switch"]')).toBeNull();
    expect(container.textContent).toContain(
      "Update the selected environments to use storage cleanup",
    );
  });

  function locked(path: string) {
    return { organization: "Example Corp", lockedSettings: [path] };
  }
});

describe("database space", () => {
  const status: DatabaseStorageStatus = {
    databaseBytes: 5 * 1024 ** 3,
    reclaimableBytes: 2 * 1024 ** 3,
    incrementalVacuumEnabled: false,
    compactCommand: "t3 doctor",
    canReclaim: true,
  };

  it("restarts the server only after confirming, and says why an attempt failed", async () => {
    state.database = [{ environmentId: "a", status }];
    state.reclaim.mockResolvedValue(
      AsyncResult.failure(Cause.fail(new Error("Agents are running"))),
    );
    show(<DatabaseStorageNotice targets={[environment("a")]} />);
    press("Label a");
    expect(state.reclaim).not.toHaveBeenCalled();
    expect(dialog()).toMatchObject({
      title: "Reclaim 2.0 GiB on Label a?",
      message:
        "Loopy on Label a stops, rebuilds its database, and starts again. It will be offline for about 2 min. Running agents stop when it restarts.",
      confirmText: "Restart and reclaim",
    });
    await act(async () => dialog().onConfirm());
    expect(state.reclaim).toHaveBeenCalledExactlyOnceWith({ environmentId: "a", input: {} });
    expect(state.alert).toHaveBeenCalledWith(
      "Could not reclaim space on Label a",
      "Agents are running",
    );
    expect(button("Label a").disabled).toBe(false);
  });

  it("copies the command where this connection cannot restart the server", () => {
    state.permitted = new Set();
    state.database = [{ environmentId: "a", status }];
    show(<DatabaseStorageNotice targets={[environment("a")]} />);
    press("Label a");
    expect(state.confirm).not.toHaveBeenCalled();
    expect(state.copy).toHaveBeenCalledWith("t3 doctor", { target: "command" });
  });
});
