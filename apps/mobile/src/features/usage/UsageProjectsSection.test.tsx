import { RegistryContext } from "@effect/atom-react";
import { projectUsageFixture } from "@t3tools/client-runtime/state/usage-fixture";
import { selectProfileUsage } from "@t3tools/client-runtime/state/usage-profile";
import {
  AuthDiagnosticsReadScope,
  ProjectId,
  type EnvironmentId,
  type SessionGrantInput,
  type UsageSummary,
  type UsageSummaryInput,
} from "@t3tools/contracts";
import { formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  hosts: [] as {
    environmentId: EnvironmentId;
    label: string;
    phase: string;
    session: unknown;
    summary: unknown;
  }[],
  requests: [] as { environmentId: string; includeProjectUsage: boolean | undefined }[],
  projects: [] as { environmentId: string; id: string; title: string }[],
}));

vi.mock("react-native", () => ({
  View: (props: { children?: ReactNode; accessibilityLabel?: string }) => (
    <div aria-label={props.accessibilityLabel}>{props.children}</div>
  ),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/ListRow", () => ({
  ListRow: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));
vi.mock("../settings/components/SettingsSection", () => ({
  SettingsSection: ({ title, children }: { title: string; children?: ReactNode }) => (
    <section aria-label={title}>{children}</section>
  ),
}));
vi.mock("../../state/entities", () => ({ useProjects: () => state.projects }));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: {} }));
vi.mock("../../state/presentation", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    environmentPresentations: {
      presentationsAtom: Atom.make(
        () =>
          new Map(
            state.hosts.map((host) => [
              host.environmentId,
              {
                entry: { target: { label: host.label } },
                connection: { phase: host.phase },
              },
            ]),
          ),
      ),
    },
  };
});
vi.mock("../../state/session", () => ({
  readEnvironmentScope: () => true,
  environmentSession: {
    sessionStateAtom: (id: string) =>
      Atom.make(() =>
        AsyncResult.success(state.hosts.find((host) => host.environmentId === id)?.session),
      ),
  },
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    usageModelFilterAtom: () => Atom.make(undefined),
    usageSummary: (target: { environmentId: string; input: UsageSummaryInput }) => {
      const { environmentId, input } = target;
      state.requests.push({ environmentId, includeProjectUsage: input.includeProjectUsage });
      return Atom.make(() =>
        AsyncResult.success(
          state.hosts.find((host) => host.environmentId === environmentId)?.summary,
        ),
      );
    },
  },
}));

import { useProjectUsage } from "../../state/usage";
import { UsageProjectsSection } from "./UsageProjectsSection";

const projectId = ProjectId.make("same-local-id");

function host(
  id: string,
  changes: { phase?: string; session?: SessionGrantInput; summary?: UsageSummary } = {},
) {
  const { environmentId, label, session, summary } = projectUsageFixture(id);
  return { environmentId, label, session, summary, phase: "connected", ...changes };
}

function Harness() {
  const { sinceDay, untilDay, timeZone } = projectUsageFixture("a").summary;
  const { usage } = useProjectUsage({ sinceDay, untilDay, timeZone }, null, true);
  return (
    <UsageProjectsSection usage={usage} metric="cost" columns={1} environments={state.hosts} />
  );
}

let registry: AtomRegistry.AtomRegistry;
let root: Root;
let container: HTMLDivElement;

function show(hosts: ReturnType<typeof host>[]) {
  state.hosts = hosts;
  act(() =>
    root.render(
      <RegistryContext.Provider value={registry}>
        <Harness />
      </RegistryContext.Provider>,
    ),
  );
}

const rows = (title: string) =>
  [...container.querySelectorAll(`section[aria-label="${title}"] div[aria-label]`)].map((row) =>
    row.getAttribute("aria-label"),
  );

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  root = createRoot(container);
  registry = AtomRegistry.make();
  state.requests = [];
  state.projects = [
    { environmentId: "a", id: projectId, title: "Loopy" },
    { environmentId: "b", id: projectId, title: "Website" },
  ];
});
afterEach(() => {
  act(() => root.unmount());
  registry.dispose();
});

it("shows the figures web's report gives the same projects", () => {
  const hosts = [host("a"), host("b")];
  const web = selectProfileUsage({
    environments: hosts.map((entry) => ({
      ...entry,
      isConnected: true,
      isPending: false,
      error: null,
    })),
    projectRefs: hosts.map(({ environmentId }) => ({ environmentId, projectId })),
    hiddenProviders: new Set(),
    modelKey: null,
  });
  const [loopy, website] = [...web.byProject.values()];
  const { unattributed, unsupported } = web.excluded;

  show(hosts);
  expect(rows("By project")).toEqual([
    `Loopy, ${formatUsd(loopy!.costUsd)}, a · ${formatTokens(loopy!.totalTokens)} tokens`,
    `Website, ${formatUsd(website!.costUsd)}, b · ${formatTokens(website!.totalTokens)} tokens`,
  ]);
  expect(rows("Not matched to a project")).toEqual([
    `Unattributed, Unpriced, ${formatTokens(unattributed.totalTokens)} tokens`,
    `Unsupported, ${formatUsd(unsupported.costUsd)}, ${formatTokens(unsupported.totalTokens)} tokens`,
  ]);
  expect(container.textContent).not.toContain("Coverage is incomplete");
});

it("asks only connected environments that may list projects, and says the rest is missing", () => {
  show([
    host("a"),
    host("b", { phase: "offline" }),
    host("c", { session: { authenticated: true, permissions: [AuthDiagnosticsReadScope] } }),
  ]);
  expect(state.requests).toEqual([{ environmentId: "a", includeProjectUsage: true }]);
  expect(rows("By project")).toEqual(["Loopy, $1.00, a · 25 tokens"]);
  expect(container.textContent).toContain("Coverage is incomplete");
});

it("folds a long list, largest first, and names a project this device does not know", () => {
  const answer = host("a");
  const [bucket] = answer.summary.buckets;
  const [share] = bucket!.projectShares!;
  const projectShares = Array.from({ length: 12 }, (_, index) => ({
    ...share!,
    projectId: ProjectId.make(`project-${index}`),
    costUsd: index,
  }));
  state.projects = projectShares.slice(0, 11).map((entry) => ({
    environmentId: "a",
    id: entry.projectId,
    title: entry.projectId,
  }));
  show([{ ...answer, summary: { ...answer.summary, buckets: [{ ...bucket!, projectShares }] } }]);
  expect(rows("By project")).toHaveLength(10);
  expect(rows("By project").slice(0, 2)).toEqual([
    "Unavailable project, $11.00, 25 tokens",
    "project-10, $10.00, 25 tokens",
  ]);
  act(() => container.querySelector("button")!.click());
  expect(rows("By project")).toHaveLength(12);
});
