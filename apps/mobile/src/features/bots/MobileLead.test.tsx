import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { RegistryContext } from "@effect/atom-react";
import { Atom, AtomRegistry } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const fixture = vi.hoisted(() => ({
  dispatch: vi.fn(),
  mount: vi.fn(),
  snapshot: vi.fn(),
  scope: vi.fn(),
}));
vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ScrollView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pressable: ({ children, onPress }: { children: ReactNode; onPress: () => void }) => (
    <button type="button" onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ dispatch: fixture.dispatch }),
  StackActions: { replace: (name: string, params: object) => ({ name, params }) },
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/SheetHeader", () => ({ SheetHeader: () => null }));
vi.mock("../../components/ui/ScreenContent", () => ({ ScreenContent: "div" }));
vi.mock("../../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("../../state/query", () => ({ useEnvironmentQuery: fixture.snapshot }));
vi.mock("../../state/entities", () => ({
  useProject: () => ({ archivedAt: null }),
  useVisibleThreadShells: () => [owner, child],
  useQuietThreadShell: () => owner,
  useEnvironmentServerConfig: () => ({ environment: { capabilities: { threadLeads: true } } }),
}));
vi.mock("../../state/shell", () => ({ environmentShell: { statusAtom: () => live } }));
vi.mock("../../state/threads", () => ({
  environmentThreadShells: {
    get hiddenThreadKeysAtom() {
      return hidden;
    },
    threadShellAtom: () => null,
  },
  threadFamilies: { mount: fixture.mount },
}));

vi.mock("../../state/session", () => ({ useEnvironmentScope: fixture.scope }));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: { get: () => null } }));
vi.mock("../threads/useOpenLinkedThread", () => ({ useOpenLinkedThread: vi.fn() }));
vi.mock("../threads/thread-inspector-navigation", () => ({
  useOpenThreadInspector: () => () => false,
}));
vi.mock("@t3tools/client-runtime/state/threadLeads", async (read) => {
  const impl = await read<typeof import("@t3tools/client-runtime/state/threadLeads")>();
  return { ...impl, createThreadLeadAtoms: () => ({ directory: () => ({}) }) };
});
import { MobileLeadSheet } from "./MobileLead";

const hidden = Atom.make(new Set());
const live = Atom.make("live");
const environmentId = EnvironmentId.make("host");
const threadId = ThreadId.make("lead");
const owner = {
  id: threadId,
  environmentId,
  projectId: ProjectId.make("project"),
  archivedAt: null,
  deletedAt: null,
  title: "Coordinator",
  lineage: { relationshipToParent: null },
  runtime: null,
  pullRequests: [],
  pendingBackgroundTasks: [],
};
const child = {
  ...owner,
  id: ThreadId.make("worker"),
  title: "Private report",
  hasPendingApprovals: true,
  latestRun: { runId: "original", status: "waiting" },
};
const lead = {
  threadId,
  projectId: owner.projectId,
  goal: "Private goal",
  linkedThreadIds: [child.id],
  workers: [{ threadId: child.id, runId: "original", task: "Fix cart" }],
};

it("opens the right worker and hides cached decisions when the host, scope or link changes", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div");
  const root = createRoot(node);
  const release = vi.fn();
  fixture.mount.mockReturnValue(release);
  const registry = AtomRegistry.make();
  fixture.scope.mockReturnValue(true);
  const snapshot = (leads: unknown[]) =>
    fixture.snapshot.mockReturnValue({
      isSuccess: true,
      isPending: true,
      data: { leads },
      successResult: null,
    });
  const render = () =>
    act(() =>
      root.render(
        <RegistryContext value={registry}>
          <MobileLeadSheet route={{ params: { environmentId, threadId } }} />
        </RegistryContext>,
      ),
    );
  try {
    snapshot([lead]);
    render();
    expect(node.textContent).toContain("Private goal");
    expect(node.querySelector("button")?.textContent).toBe("Fix cartReview approval");
    act(() => node.querySelector("button")!.click());
    expect(fixture.dispatch).toHaveBeenCalledWith({
      name: "Thread",
      params: { environmentId, threadId: child.id },
    });
    act(() => registry.set(live, "cached"));
    expect(node.textContent).not.toMatch(/Private|Fix cart/);
    expect(release).toHaveBeenCalledTimes(2);
    fixture.scope.mockReturnValue(false);
    act(() => registry.set(live, "live"));
    expect(node.textContent).not.toMatch(/Private|Fix cart/);
    fixture.scope.mockReturnValue(true);
    snapshot([{ ...lead, linkedThreadIds: [], workers: [] }]);
    render();
    expect(node.querySelector("button")).toBeNull();
    snapshot([]);
    render();
    expect(node.textContent).not.toContain("Private goal");
  } finally {
    act(() => root.unmount());
    registry.dispose();
    vi.unstubAllGlobals();
  }
});
