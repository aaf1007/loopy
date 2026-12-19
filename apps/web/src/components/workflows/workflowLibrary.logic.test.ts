import { EnvironmentId, ProjectId, type StudioSummary } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  workflowCreateTarget,
  workflowLibraryProjectKey,
  workflowLibraryRows,
  type WorkflowLibraryEntry,
  type WorkflowLibraryProject,
} from "./workflowLibrary.logic";

const project = (environment: string, id: string, title: string): WorkflowLibraryProject => ({
  environmentId: EnvironmentId.make(environment),
  projectId: ProjectId.make(id),
  title,
  environmentLabel: environment === "laptop" ? "Laptop" : "VPS",
  workspaceRoot: `/code/${id}`,
});
const summary = (id: string, name: string, updatedAt: number, archived = false): StudioSummary => ({
  id,
  name,
  revision: 1,
  archived,
  updatedAt,
});

const web = project("laptop", "web", "Web");
const api = project("laptop", "api", "API");
const remote = project("vps", "web", "Web");
const projects = [web, api, remote];
const entries = new Map<string, WorkflowLibraryEntry>([
  [
    workflowLibraryProjectKey(web),
    { status: "ready", items: [summary("w1", "Release", 10), summary("w2", "Old", 50, true)] },
  ],
  [workflowLibraryProjectKey(api), { status: "failed", items: [summary("a1", "PR review", 30)] }],
  [workflowLibraryProjectKey(remote), { status: "loading", items: [summary("r1", "Audit", 20)] }],
]);
const names = (rows: ReturnType<typeof workflowLibraryRows>) =>
  rows.map((row) => `${row.summary.name}@${row.project.environmentId}/${row.project.projectId}`);

describe("the workflow library", () => {
  it("lists every project's active workflows, newest first, keeping what a failed read knew", () => {
    expect(names(workflowLibraryRows(projects, entries, {}, ""))).toEqual([
      "PR review@laptop/api",
      "Audit@vps/web",
      "Release@laptop/web",
    ]);
  });

  it("narrows to a server or a project, which only matches on its own server", () => {
    expect(names(workflowLibraryRows(projects, entries, { env: "vps" }, ""))).toEqual([
      "Audit@vps/web",
    ]);
    expect(
      names(workflowLibraryRows(projects, entries, { env: "laptop", project: "web" }, "")),
    ).toEqual(["Release@laptop/web"]);
  });

  it("matches every word of a search against the workflow, project and server", () => {
    expect(names(workflowLibraryRows(projects, entries, {}, "  web  "))).toEqual([
      "Audit@vps/web",
      "Release@laptop/web",
    ]);
    expect(names(workflowLibraryRows(projects, entries, {}, "audit VPS"))).toEqual([
      "Audit@vps/web",
    ]);
    expect(names(workflowLibraryRows(projects, entries, {}, "old"))).toEqual([]);
  });

  it("creates in the scoped or only project, and asks otherwise", () => {
    expect(workflowCreateTarget(projects, { env: "vps", project: "web" })).toBe(remote);
    expect(workflowCreateTarget(projects, { env: "vps" })).toBe(remote);
    expect(workflowCreateTarget([api], {})).toBe(api);
    expect(workflowCreateTarget(projects, {})).toBeNull();
    expect(workflowCreateTarget(projects, { env: "laptop" })).toBeNull();
  });
});
