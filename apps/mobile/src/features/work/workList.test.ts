import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadShellFixture } from "../../test-fixtures";
import { buildHomeProjectScopes } from "../home/homeThreadList";
import { buildWorkListItems, findWorkProjectScope, type WorkListItem } from "./workList";

const laptop = EnvironmentId.make("laptop");
const desktop = EnvironmentId.make("desktop");
const repositoryIdentity = {
  canonicalKey: "github.com/example/app",
  locator: {
    source: "git-remote" as const,
    remoteName: "origin",
    remoteUrl: "git@github.com:example/app.git",
  },
};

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
    Pick<EnvironmentThreadShell, "environmentId" | "id" | "projectId">,
): EnvironmentThreadShell {
  return makeThreadShellFixture({ title: input.id, ...input });
}

const appOnLaptop = makeProject({
  environmentId: laptop,
  id: ProjectId.make("app-laptop"),
  title: "app",
  repositoryIdentity,
});
const appOnDesktop = makeProject({
  environmentId: desktop,
  id: ProjectId.make("app-desktop"),
  title: "app",
  repositoryIdentity,
});
const other = makeProject({ environmentId: laptop, id: ProjectId.make("other"), title: "other" });

function rows(items: ReadonlyArray<WorkListItem>) {
  return items.map((item) =>
    item.type === "header"
      ? `${item.group} (${item.count})`
      : item.type === "thread"
        ? `  ${item.thread.id}${item.parentTitle === null ? "" : ` in ${item.parentTitle}`}`
        : "  more",
  );
}

describe("findWorkProjectScope", () => {
  const scopes = buildHomeProjectScopes({
    projects: [appOnLaptop, appOnDesktop, other],
    environmentId: null,
    projectGroupingMode: "repository",
  });

  it("finds every machine's copy of a project from one of them", () => {
    expect(findWorkProjectScope(scopes, desktop, appOnDesktop.id)?.projectRefs).toEqual([
      { environmentId: laptop, projectId: appOnLaptop.id },
      { environmentId: desktop, projectId: appOnDesktop.id },
    ]);
  });

  it("finds nothing for a project it does not know", () => {
    expect(findWorkProjectScope(scopes, desktop, other.id)).toBeNull();
  });

  it("skips archived projects, which the project filter does not offer", () => {
    const archived = buildHomeProjectScopes({
      projects: [{ ...other, archivedAt: "2026-06-02T00:00:00.000Z" }],
      environmentId: null,
      projectGroupingMode: "repository",
    });
    expect(findWorkProjectScope(archived, laptop, other.id)).toBeNull();
  });
});

describe("buildWorkListItems", () => {
  const projectRefs = [
    { environmentId: laptop, projectId: appOnLaptop.id },
    { environmentId: desktop, projectId: appOnDesktop.id },
  ];

  it("lists the scope's threads from every machine under their non-empty groups", () => {
    const failed = makeThread({
      environmentId: desktop,
      projectId: appOnDesktop.id,
      id: ThreadId.make("failed"),
      latestRun: {
        runId: RunId.make("run-1"),
        status: "failed",
        requestedAt: "2026-06-01T00:00:00.000Z",
        startedAt: "2026-06-01T00:00:00.000Z",
        completedAt: "2026-06-01T00:10:00.000Z",
        assistantMessageId: null,
      },
    });
    const done = makeThread({
      environmentId: laptop,
      projectId: appOnLaptop.id,
      id: ThreadId.make("done"),
    });
    const elsewhere = makeThread({
      environmentId: laptop,
      projectId: other.id,
      id: ThreadId.make("elsewhere"),
    });

    expect(
      rows(buildWorkListItems({ threads: [done, elsewhere, failed], projectRefs, doneLimit: 20 })),
    ).toEqual(["failed (1)", "  failed", "done (1)", "  done"]);
  });

  it("names a subagent's parent thread", () => {
    const parent = makeThread({
      environmentId: laptop,
      projectId: appOnLaptop.id,
      id: ThreadId.make("parent"),
      title: "Refactor auth",
      updatedAt: "2026-06-02T00:00:00.000Z",
    });
    const subagent = makeThread({
      environmentId: laptop,
      projectId: appOnLaptop.id,
      id: ThreadId.make("subagent"),
      lineage: {
        rootThreadId: parent.id,
        parentThreadId: parent.id,
        relationshipToParent: "subagent",
      },
    });

    expect(
      rows(buildWorkListItems({ threads: [subagent, parent], projectRefs, doneLimit: 20 })),
    ).toEqual(["done (2)", "  parent", "  subagent in Refactor auth"]);
  });

  it("shows the newest Done threads up to the limit, counting them all, then a show-more row", () => {
    const threads = ["a", "b", "c"].map((name, index) =>
      makeThread({
        environmentId: laptop,
        projectId: appOnLaptop.id,
        id: ThreadId.make(name),
        updatedAt: `2026-06-0${index + 1}T00:00:00.000Z`,
      }),
    );
    const items = buildWorkListItems({ threads, projectRefs, doneLimit: 2 });

    expect(rows(items)).toEqual(["done (3)", "  c", "  b", "  more"]);
    expect(items.filter((item) => item.type === "thread" && item.isLast)).toHaveLength(1);
    expect(rows(buildWorkListItems({ threads, projectRefs, doneLimit: 4 }))).toEqual([
      "done (3)",
      "  c",
      "  b",
      "  a",
    ]);
  });
});
