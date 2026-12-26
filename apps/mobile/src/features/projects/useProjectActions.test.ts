import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, type Atom } from "effect/reactivity";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { TextInputDialogRequest } from "../../components/ui/Dialog.types";
import { makeThreadShellFixture } from "../../test-fixtures";

const state = vi.hoisted(() => ({
  operable: new Set<string>(),
  failing: new Set<string>(),
  onRequest: undefined as ((environmentId: string) => void) | undefined,
  requests: [] as { action: string; environmentId: string; input: object }[],
  prompts: [] as TextInputDialogRequest[],
  confirms: [] as { title: string; message?: string; onConfirm: () => Promise<void> }[],
  alerts: [] as { title: string; message: string | undefined }[],
  drafts: [] as { key: string; movedTo?: string }[],
}));

vi.mock("react", () => ({ useRef: (current: unknown) => ({ current }) }));
vi.mock("../../components/ui/Dialog", () => ({
  alert: (title: string, message?: string) => void state.alerts.push({ title, message }),
  confirm: (dialog: (typeof state.confirms)[number]) => void state.confirms.push(dialog),
  prompt: (dialog: TextInputDialogRequest) => void state.prompts.push(dialog),
}));
vi.mock("../../state/session", () => ({
  readEnvironmentScope: (environmentId: string) => state.operable.has(environmentId),
}));
vi.mock("../../state/presentation", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    connectedEnvironmentIdsAtom: Atom.make([]).pipe(Atom.keepAlive),
    environmentPresentations: {
      presentationAtom: (environmentId: string) =>
        Atom.make({ entry: { target: { label: `${environmentId} label` } } }),
    },
  };
});
vi.mock("../../state/olderSettledShelf", () => ({ readUnloadedThreadCount: () => 0 }));
vi.mock("../../state/threads", async () => {
  const { Atom } = await import("effect/reactivity");
  return { environmentThreadShells: { threadShellsAtom: Atom.make([]).pipe(Atom.keepAlive) } };
});
vi.mock("../../state/projects", () => ({
  projectEnvironment: Object.fromEntries(
    ["update", "delete"].map((action) => [
      action,
      async (request: { environmentId: string; input: object }) => {
        state.requests.push({ action, ...request });
        state.onRequest?.(request.environmentId);
        return state.failing.has(request.environmentId)
          ? AsyncResult.failure(Cause.fail(new Error("Server rejected it")))
          : AsyncResult.success(undefined);
      },
    ]),
  ),
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: unknown) => command,
}));
vi.mock("../../state/use-composer-drafts", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    composerDraftsAtom: Atom.make({}).pipe(Atom.keepAlive),
    waitForComposerDraftsLoaded: async () => {},
    findNewTaskDraftKeys: (_drafts: unknown, project: { projectId: string }) => [
      `draft-${project.projectId}`,
    ],
    clearComposerDraft: (key: string) => void state.drafts.push({ key }),
    retargetNewTaskDraft: (key: string, project: { projectId: string }) =>
      void state.drafts.push({ key, movedTo: project.projectId }),
  };
});

import { appAtomRegistry } from "../../state/atom-registry";
import { connectedEnvironmentIdsAtom } from "../../state/presentation";
import { environmentThreadShells } from "../../state/threads";
import { buildHomeProjectScopes } from "../home/homeThreadList";
import { useProjectActions } from "./useProjectActions";

const laptop = EnvironmentId.make("laptop");
const server = EnvironmentId.make("server");
const repositoryIdentity = {
  canonicalKey: "github.com/acme/app",
  locator: {
    source: "git-remote" as const,
    remoteName: "origin",
    remoteUrl: "https://github.com/acme/app",
  },
};
const makeProject = (environmentId: EnvironmentId): EnvironmentProject => ({
  environmentId,
  id: ProjectId.make(`app-${environmentId}`),
  title: "App",
  workspaceRoot: `/${environmentId}/app`,
  repositoryIdentity,
  defaultModelSelection: null,
  scripts: [],
  createdAt: "2026-06-01T00:00:00.000Z",
  updatedAt: "2026-06-01T00:00:00.000Z",
});
const projects = [makeProject(laptop), makeProject(server)];
const scopeFor = (environmentId: EnvironmentId | null) =>
  buildHomeProjectScopes({ projects, environmentId, projectGroupingMode: "repository" })[0]!;
const connect = (...ids: EnvironmentId[]) =>
  appAtomRegistry.set(connectedEnvironmentIdsAtom as Atom.Writable<readonly EnvironmentId[]>, ids);
const requestedEnvironments = () => state.requests.map((request) => request.environmentId);

beforeEach(() => {
  state.operable = new Set([laptop, server]);
  state.failing = new Set();
  state.onRequest = undefined;
  state.requests = [];
  state.prompts = [];
  state.confirms = [];
  state.alerts = [];
  state.drafts = [];
  connect(laptop, server);
});

describe("pinning a project", () => {
  it("reaches the machines an environment filter hides", async () => {
    await useProjectActions().setPinned(scopeFor(laptop), true);

    expect(state.requests).toEqual([
      { action: "update", environmentId: laptop, input: { projectId: "app-laptop", pinned: true } },
      { action: "update", environmentId: server, input: { projectId: "app-server", pinned: true } },
    ]);
  });

  it("shows a pin that only a hidden machine has", () => {
    const [scope] = buildHomeProjectScopes({
      projects: [projects[0]!, { ...projects[1]!, pinnedAt: "2026-06-02T00:00:00.000Z" }],
      environmentId: laptop,
      projectGroupingMode: "repository",
    });
    expect(scope!.pinned).toBe(true);
  });

  it("writes nothing while one of its machines is offline", async () => {
    connect(laptop);
    await useProjectActions().setPinned(scopeFor(laptop), true);

    expect(state.requests).toEqual([]);
    expect(state.alerts).toEqual([
      {
        title: 'Failed to update "App"',
        message: "Connect every machine with this project to change this.",
      },
    ]);
  });

  it("stops with one alert when access is revoked between machines", async () => {
    state.onRequest = () => state.operable.delete(server);
    await useProjectActions().setPinned(scopeFor(null), true);

    expect(requestedEnvironments()).toEqual([laptop]);
    expect(state.alerts.map((alert) => alert.message)).toEqual([
      "This connection cannot change projects in this environment.",
    ]);
  });

  it("stops at the first machine that fails", async () => {
    state.failing.add(laptop);
    await useProjectActions().setPinned(scopeFor(null), true);

    expect(requestedEnvironments()).toEqual([laptop]);
    expect(state.alerts.map((alert) => alert.message)).toEqual(["Server rejected it"]);
  });
});

describe("editing a project", () => {
  it("renames only what is shown, and ignores an unchanged or empty name", () => {
    useProjectActions().rename(scopeFor(laptop));
    const { initialValue, onConfirm } = state.prompts[0]!;
    onConfirm(` ${initialValue} `);
    onConfirm("  ");
    expect(state.requests).toEqual([]);

    onConfirm(" Shop ");
    expect(state.requests).toEqual([
      {
        action: "update",
        environmentId: laptop,
        input: { projectId: "app-laptop", title: "Shop" },
      },
    ]);
  });

  it("replaces an icon file with the typed icon, and refuses longer text", () => {
    useProjectActions().chooseIcon(scopeFor(laptop));
    state.prompts[0]!.onConfirm("shop");
    expect(state.requests).toEqual([]);
    expect(state.alerts).toHaveLength(1);

    state.prompts[0]!.onConfirm("🚀");
    expect(state.requests.map((request) => request.input)).toEqual([
      {
        projectId: "app-laptop",
        faviconPath: null,
        projectIcon: { kind: "emoji", emoji: "🚀" },
      },
    ]);
  });
});

describe("removing a project", () => {
  it("removes only the shown checkout, and says so, while another machine has the project", async () => {
    appAtomRegistry.set(
      environmentThreadShells.threadShellsAtom as Atom.Writable<readonly object[]>,
      [
        makeThreadShellFixture({ environmentId: laptop, projectId: projects[0]!.id }),
        makeThreadShellFixture({ environmentId: server, projectId: projects[1]!.id }),
      ],
    );
    useProjectActions().remove(scopeFor(laptop));

    expect(state.requests).toEqual([]);
    expect(state.confirms[0]!.title).toBe("Remove checkout");
    expect(state.confirms[0]!.message).toContain("delete its 1 thread?");
    await state.confirms[0]!.onConfirm();
    expect(state.requests).toEqual([
      { action: "delete", environmentId: laptop, input: { projectId: "app-laptop", force: true } },
    ]);
    expect(state.drafts).toEqual([{ key: "draft-app-laptop", movedTo: "app-server" }]);
  });

  it("removes the project from every machine when all are shown", async () => {
    useProjectActions().remove(scopeFor(null));

    expect(state.confirms[0]!.title).toBe("Remove project");
    await state.confirms[0]!.onConfirm();
    expect(requestedEnvironments()).toEqual([laptop, server]);
    expect(state.drafts).toEqual([{ key: "draft-app-laptop" }, { key: "draft-app-server" }]);
  });

  it("moves the drafts of a removed checkout to the one whose removal failed", async () => {
    state.failing.add(server);
    useProjectActions().remove(scopeFor(null));

    await state.confirms[0]!.onConfirm();
    expect(requestedEnvironments()).toEqual([laptop, server]);
    expect(state.drafts).toEqual([{ key: "draft-app-laptop", movedTo: "app-server" }]);
  });

  it("checks access again after the question", async () => {
    useProjectActions().remove(scopeFor(laptop));
    state.operable.clear();
    await state.confirms[0]!.onConfirm();

    expect(state.requests).toEqual([]);
    expect(state.alerts.map((alert) => alert.title)).toEqual(['Failed to remove "App"']);
  });
});
