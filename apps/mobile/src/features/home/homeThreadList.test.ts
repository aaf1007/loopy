import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  groupHomeAgents,
  buildHomeProjectScopes,
  findHomeProjectScope,
  groupHomeProjects,
  homeProjectSections,
} from "./homeThreadList";
import { makeThreadShellFixture } from "../../test-fixtures";
import { groupHomeWorktrees } from "./homeWorktrees";
import {
  buildThreadListV2ListItems,
  buildThreadListV2Items,
  threadListV2ListItemsAreEqual,
} from "../threads/threadListV2";

function makeProject(
  input: Partial<EnvironmentProject> & Pick<EnvironmentProject, "environmentId" | "id" | "title">,
): EnvironmentProject {
  return {
    workspaceRoot: `/workspaces/${input.id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
    ...input,
  };
}

function makeThread(
  input: Partial<EnvironmentThreadShell> &
    Pick<EnvironmentThreadShell, "environmentId" | "id" | "projectId" | "title">,
): EnvironmentThreadShell {
  return makeThreadShellFixture({
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
    archivedAt: null,
    latestUserMessageAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    ...input,
  });
}

describe("home project scopes", () => {
  it("interleaves projects by last user message with project grouping off", () => {
    const environmentId = EnvironmentId.make("local");
    const projects = ["web", "mobile"].map((title) =>
      makeProject({ environmentId, id: ProjectId.make(title), title }),
    );
    const thread = (project: string, title: string, hour: number) =>
      makeThread({
        environmentId,
        projectId: ProjectId.make(project),
        id: ThreadId.make(title),
        title,
        latestUserAuthoredMessageAt: `2026-06-01T${hour}:00:00.000Z`,
      });
    const layout = buildThreadListV2Items({
      threads: [
        thread("web", "oldest", 10),
        thread("web", "latest", 12),
        thread("mobile", "middle", 11),
      ],
      environmentId: null,
      searchQuery: "",
      now: "2026-06-01T13:00:00.000Z",
    });
    const { items } = homeProjectSections(
      {
        items: buildThreadListV2ListItems({ items: layout.items, pendingTasks: [] }),
        scopes: buildHomeProjectScopes({
          projects,
          environmentId: null,
          projectGroupingMode: "separate",
        }),
        selectedProject: null,
        searchQuery: "",
      },
      { groupThreadsByProject: false },
    );
    expect(
      items.map((row) => (row.type === "v2-thread" ? row.item.thread.title : row.type)),
    ).toEqual(["latest", "middle", "oldest"]);
  });

  it("collapses one host's project without hiding pins, shelves or another host's chats", () => {
    const projectId = ProjectId.make("app");
    const projects = ["local", "remote"].map((title) =>
      makeProject({
        id: projectId,
        title,
        environmentId: EnvironmentId.make(title),
      }),
    );
    const scopes = buildHomeProjectScopes({
      projects,
      environmentId: null,
      projectGroupingMode: "separate",
    });
    const row = (host: string, title: string, pinned = false) => ({
      thread: makeThread({
        projectId,
        environmentId: EnvironmentId.make(host),
        title,
        id: ThreadId.make(title),
      }),
      variant: "card" as const,
      pinned,
      snoozed: false,
      wokeAt: null,
      isLast: false,
    });
    const items = buildThreadListV2ListItems({
      items: [
        row("local", "pin", true),
        row("remote", "first"),
        row("local", "hidden"),
        row("remote", "second"),
        row("local", "busy"),
      ],
      pendingTasks: [],
      workingCount: 1,
      workingShelfExpanded: true,
      workingShelfHeaderIndex: 4,
    });
    const input = { items, scopes, searchQuery: "", selectedProject: null };
    const saved = { collapsedProjectGroups: [scopes[0]!.key] };
    const labels = (settings: Parameters<typeof homeProjectSections>[1]) =>
      homeProjectSections(input, settings).items.map((item) =>
        item.type === "v2-project"
          ? [item.title, item.expanded, item.count]
          : item.type === "v2-thread"
            ? item.item.thread.title
            : item.type,
      );
    const grouped = [
      "pin",
      ["local", false, 1],
      ["remote", true, 2],
      "first",
      "second",
      "v2-working-shelf",
      "busy",
    ];
    expect(labels(saved)).toEqual(grouped);
    expect(homeProjectSections(input, { ...saved, groupThreadsByProject: false })).toEqual({
      showProjects: false,
      items,
    });
    expect(labels({ ...saved, groupThreadsByProject: true })).toEqual(grouped);
    expect(labels(null)).toEqual([
      "pin",
      ["local", true, 1],
      "hidden",
      ["remote", true, 2],
      "first",
      "second",
      "v2-working-shelf",
      "busy",
    ]);
  });

  it("redraws a project header when its pin changes, not when the list is rebuilt", () => {
    const project = makeProject({
      id: ProjectId.make("app"),
      title: "App",
      environmentId: EnvironmentId.make("local"),
    });
    const header = (projects: EnvironmentProject[]) =>
      groupHomeProjects(
        [],
        buildHomeProjectScopes({ projects, environmentId: null, projectGroupingMode: "separate" }),
        new Set(),
      )[0]!;

    expect(threadListV2ListItemsAreEqual(header([project]), header([project]))).toBe(true);
    expect(
      threadListV2ListItemsAreEqual(
        header([project]),
        header([{ ...project, pinnedAt: "2026-06-02T00:00:00.000Z" }]),
      ),
    ).toBe(false);
  });

  it("nests active chats by checkout and keeps idle, pinned, and settled rows accessible", () => {
    const environmentId = EnvironmentId.make("local");
    const projectId = ProjectId.make("loopy");
    const project = makeProject({
      environmentId,
      id: projectId,
      workspaceRoot: "/root",
      title: "Loopy",
    });
    const row = (title: string, worktreePath: string | null, pinned = false) => ({
      thread: makeThread({
        environmentId,
        projectId,
        id: ThreadId.make(title),
        title,
        worktreePath,
      }),
      pinned,
      variant: "card" as const,
      snoozed: false,
      wokeAt: null,
      isLast: false,
    });
    const items = buildThreadListV2ListItems({
      items: [
        row("pin", "/side", true),
        row("one", "/side"),
        row("two", "/side"),
        row("three", null),
      ],
      pendingTasks: [],
      settledCount: 2,
      settledShelfExpanded: false,
      settledShelfHeaderIndex: 4,
    });
    const scopes = buildHomeProjectScopes({
      projects: [project],
      environmentId: null,
      projectGroupingMode: "separate",
    });
    const projectRows = groupHomeProjects(items, scopes, new Set());
    const projectCheckout = projectRows.find((row) => row.type === "v2-checkout");
    expect(projectCheckout).toMatchObject({ path: "/side", count: 2, expanded: true });
    expect(
      groupHomeProjects(items, scopes, new Set(), new Set([projectCheckout!.key])).map((row) =>
        row.type === "v2-thread" ? row.item.thread.title : row.type,
      ),
    ).toEqual(["pin", "v2-project", "three", "v2-checkout", "v2-settled-shelf"]);
    const inventory = new Map([
      [
        "local:loopy",
        [
          { path: "/root", branch: "main", isProjectRoot: true, head: null },
          { path: "/empty", branch: "loopy/empty", isProjectRoot: false, head: null },
          { path: "/side", branch: "loopy/sidebar", isProjectRoot: false, head: null },
        ],
      ],
    ]);
    const group = (
      keys: string[] = [],
      more: Partial<Parameters<typeof groupHomeWorktrees>[0]> = {},
    ) =>
      groupHomeWorktrees({
        projects: [project],
        inventory,
        items,
        collapsed: new Set(keys),
        ...more,
      });
    const labels = (grouped: ReturnType<typeof group>) =>
      grouped.items.map((item) =>
        item.type === "v2-thread"
          ? item.item.thread.title
          : item.type === "v2-checkout"
            ? item.branch
            : item.type,
      );
    const grouped = group();
    expect(grouped.primary?.checkout.branch).toBe("main");
    expect(labels(grouped)).toEqual([
      "pin",
      "three",
      "loopy/sidebar",
      "one",
      "two",
      "v2-inactive-checkouts",
      "v2-settled-shelf",
    ]);
    const side = grouped.items[2]!;
    expect(side).toMatchObject({ count: 2, expanded: true, availability: "ready" });
    expect(grouped.items[3]).toMatchObject({ nested: true });
    expect(grouped.items[5]).toMatchObject({ count: 1, expanded: false });
    expect(labels(group([], { showInactive: true })).slice(5)).toEqual([
      "v2-inactive-checkouts",
      "loopy/empty",
      "v2-settled-shelf",
    ]);
    const parked = makeThread({
      environmentId,
      projectId,
      id: ThreadId.make("parked"),
      title: "parked",
      delegatedFrom: { environmentId, threadId: ThreadId.make("three"), title: "three" },
      worktreePath: "/empty",
      settledOverride: "settled",
    });
    expect(labels(group([], { inUse: [parked] })).slice(2, 4)).toEqual([
      "loopy/empty",
      "loopy/sidebar",
    ]);
    const withDraft = buildThreadListV2ListItems({
      items: [],
      pendingTasks: [
        {
          kind: "draft",
          key: "draft-task:next",
          draftKey: "next",
          title: "Next",
          createdAt: "2026-06-01T00:00:00.000Z",
          environmentId,
          projectId,
          projectTitle: undefined,
          projectCwd: undefined,
          draft: {
            text: "Next",
            attachments: [],
            workspaceSelection: { mode: "local", branch: "loopy/empty", worktreePath: "/empty" },
          },
        },
      ],
    });
    expect(labels(group([], { items: withDraft }))).toEqual([
      "v2-pending",
      "loopy/empty",
      "v2-inactive-checkouts",
    ]);
    expect(group([side.key]).items).toHaveLength(5);
    expect(group([side.key]).items.at(-1)?.type).toBe("v2-settled-shelf");
    expect(groupHomeWorktrees({ projects: [], items, inventory, collapsed: new Set() }).items).toBe(
      items,
    );
  });
  it("filters threads across both scratch hosts while retaining the selected environment boundary", () => {
    const localEnvironmentId = EnvironmentId.make("local");
    const remoteEnvironmentId = EnvironmentId.make("remote");
    const projects = [
      makeProject({
        environmentId: localEnvironmentId,
        id: ProjectId.make("scratch-local"),
        title: "No project",
        workspaceRoot: "/local/scratch",
        isScratch: true,
      }),
      makeProject({
        environmentId: remoteEnvironmentId,
        id: ProjectId.make("scratch-remote"),
        title: "No project",
        workspaceRoot: "/remote/scratch",
        isScratch: true,
      }),
      makeProject({
        environmentId: remoteEnvironmentId,
        id: ProjectId.make("ordinary"),
        title: "No project",
      }),
    ];
    const threads = projects.map((project) =>
      makeThread({
        environmentId: project.environmentId,
        projectId: project.id,
        id: ThreadId.make(`thread-${project.id}`),
        title: project.id,
      }),
    );
    const scopes = buildHomeProjectScopes({
      projects,
      environmentId: null,
      projectGroupingMode: "separate",
    });
    expect(scopes).toHaveLength(2);
    const scratchScope = scopes.find((scope) => scope.representative.isScratch)!;
    const filtered = buildThreadListV2Items({
      threads,
      environmentId: null,
      projectRefs: scratchScope.projectRefs,
      searchQuery: "",
      now: "2026-06-01T00:00:00.000Z",
    });
    expect(filtered.items.map((item) => item.thread.id).sort()).toEqual(
      threads
        .slice(0, 2)
        .map((thread) => thread.id)
        .sort(),
    );
    const remoteScopes = buildHomeProjectScopes({
      projects,
      environmentId: remoteEnvironmentId,
      projectGroupingMode: "separate",
    });
    const remoteScratch = remoteScopes.find((scope) => scope.representative.isScratch)!;
    expect(remoteScratch.key).toBe(scratchScope.key);
    expect(remoteScratch.projectRefs).toEqual([
      { environmentId: remoteEnvironmentId, projectId: projects[1]!.id },
    ]);
    expect(
      buildThreadListV2Items({
        threads,
        environmentId: remoteEnvironmentId,
        projectRefs: remoteScratch.projectRefs,
        searchQuery: "",
        now: "2026-06-01T00:00:00.000Z",
      }).items.map((item) => item.thread.id),
    ).toEqual([threads[1]!.id]);
  });

  it("keeps repository identity from an older duplicate when the freshness winner lacks it", () => {
    const localEnvironmentId = EnvironmentId.make("environment-local");
    const remoteEnvironmentId = EnvironmentId.make("environment-remote");
    const repositoryIdentity = {
      canonicalKey: "github.com/pingdotgg/t3code",
      locator: {
        source: "git-remote" as const,
        remoteName: "origin",
        remoteUrl: "git@github.com:pingdotgg/t3code.git",
      },
    };
    const projects = [
      makeProject({
        environmentId: localEnvironmentId,
        id: ProjectId.make("project-local"),
        title: "t3code",
        repositoryIdentity,
      }),
      makeProject({
        environmentId: remoteEnvironmentId,
        id: ProjectId.make("project-remote-with-identity"),
        title: "t3code",
        workspaceRoot: "/remote/t3code",
        repositoryIdentity,
        updatedAt: "2026-06-01T00:00:00.000Z",
      }),
      makeProject({
        environmentId: remoteEnvironmentId,
        id: ProjectId.make("project-remote-fresh"),
        title: "t3code",
        workspaceRoot: "/remote/t3code/",
        updatedAt: "2026-06-02T00:00:00.000Z",
      }),
    ];

    const scopes = buildHomeProjectScopes({
      projects,
      environmentId: null,
      projectGroupingMode: "repository",
    });

    expect(scopes).toHaveLength(1);
    expect(scopes[0]?.representative.id).toBe(ProjectId.make("project-local"));
    expect(scopes[0]?.projects.map((project) => project.id)).toContain(
      ProjectId.make("project-remote-fresh"),
    );
    expect(scopes[0]?.projectRefs).toHaveLength(3);
  });

  it("does not merge unrelated repositories that share a title", () => {
    const environmentId = EnvironmentId.make("environment-1");
    const projects = ["one", "two"].map((name) =>
      makeProject({
        environmentId,
        id: ProjectId.make(`project-${name}`),
        title: "app",
        repositoryIdentity: {
          canonicalKey: `github.com/example/${name}`,
          locator: {
            source: "git-remote" as const,
            remoteName: "origin",
            remoteUrl: `git@github.com:example/${name}.git`,
          },
        },
      }),
    );

    expect(
      buildHomeProjectScopes({
        projects,
        environmentId: null,
        projectGroupingMode: "repository",
      }),
    ).toHaveLength(2);
  });

  it("prefers an exact scope key over a project ID that collides with it", () => {
    const environmentId = EnvironmentId.make("environment-local");
    const collidingProject = makeProject({
      environmentId,
      id: ProjectId.make("/workspaces/target"),
      title: "Colliding",
      workspaceRoot: "/workspaces/colliding",
    });
    const targetProject = makeProject({
      environmentId,
      id: ProjectId.make("project-target"),
      title: "Target",
      workspaceRoot: "/workspaces/target",
    });
    const scopes = buildHomeProjectScopes({
      projects: [collidingProject, targetProject],
      environmentId: null,
      projectGroupingMode: "separate",
    });
    const targetScope = scopes.find((scope) => scope.title === "Target");
    expect(scopes.map((scope) => scope.title)).toEqual(["Colliding", "Target"]);
    expect(targetScope?.key).toBe("environment-local:/workspaces/target");

    expect(findHomeProjectScope(scopes, "environment-local:/workspaces/target")).toBe(targetScope);
    expect(findHomeProjectScope(scopes, "environment-local:project-target")).toBe(targetScope);
    expect(findHomeProjectScope(scopes, "environment-local:missing")).toBeNull();
    expect(findHomeProjectScope(scopes, null)).toBeNull();
  });
});

it("keeps agent families scoped by host and excludes archived children and ordinary forks", () => {
  const parentThreadId = ThreadId.make("parent");
  const child = makeThread({
    id: ThreadId.make("agent"),
    title: "Review",
    projectId: ProjectId.make("app"),
    environmentId: EnvironmentId.make("local"),
    lineage: { rootThreadId: parentThreadId, parentThreadId, relationshipToParent: "subagent" },
  });
  const remote = { ...child, environmentId: EnvironmentId.make("remote") };
  const agents = groupHomeAgents([
    child,
    remote,
    { ...child, archivedAt: child.createdAt },
    { ...child, lineage: { ...child.lineage, relationshipToParent: "fork" } },
  ]);
  expect(agents.get("local:parent")).toEqual([child]);
  expect(agents.get("remote:parent")).toEqual([remote]);
});
