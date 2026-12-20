import { ProjectId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { scopeProjectRef } from "../environment/scoped.ts";
import { buildProjectGroups } from "./projectGrouping.ts";
import { projectProfileFixtures } from "./projectProfileFixtures.ts";
import {
  createProjectScopeResolver,
  projectSelection,
  reduceProjectProfiles,
  type ProjectProfileState,
} from "./projectProfiles.ts";

describe("project profiles", () => {
  const { app, clone, website, projects, settings, local, remote, work, home, appKey, websiteKey } =
    projectProfileFixtures();
  const state: ProjectProfileState = {
    projectProfiles: [work, home],
    activeProjectProfileId: work.id,
    sidebarProjectScopeKeys: [],
  };

  it("changes only one membership and keeps manual changes out of saved profiles", () => {
    const edited = reduceProjectProfiles(state, {
      type: "set-membership",
      id: work.id,
      projectKeys: [websiteKey, "missing", websiteKey],
    });
    expect(edited.projectProfiles).toEqual([
      { ...work, projectKeys: [websiteKey, "missing"] },
      home,
    ]);
    expect(
      reduceProjectProfiles(edited, {
        type: "set-membership",
        id: work.id,
        projectKeys: [websiteKey, "missing", websiteKey],
      }),
    ).toBe(edited);
    const manual = reduceProjectProfiles(edited, { type: "manual", projectKeys: [appKey] });
    expect(projectSelection(manual)).toEqual({ kind: "manual", projectKeys: [appKey] });
    expect(manual.projectProfiles).toBe(edited.projectProfiles);
    const selected = reduceProjectProfiles(manual, { type: "select", id: home.id });
    expect(projectSelection(selected)).toEqual({ kind: "profile", profile: home });
    expect(projectSelection(reduceProjectProfiles(selected, { type: "select", id: null }))).toEqual(
      { kind: "all" },
    );
  });

  it.each([
    { type: "create", profile: { ...home, name: "New" } },
    { type: "create", profile: { ...home, id: "new", name: "  " } },
    { type: "rename", id: work.id, name: " PERSONAL " },
    { type: "reorder", id: work.id, toIndex: 2 },
    { type: "select", id: "deleted" },
    { type: "delete", id: "deleted" },
  ] as const)("ignores invalid or stale $type actions", (action) => {
    expect(reduceProjectProfiles(state, action)).toBe(state);
  });

  it("resolves both hosts after a rename, including checkout aliases but excluding archived IDs", () => {
    const earlier = {
      ...app,
      id: ProjectId.make("earlier"),
      updatedAt: "2025-12-01T00:00:00.000Z",
    };
    const renamed = [{ ...app, title: "Desktop app" }, clone, earlier, ...projects.slice(2)];
    const resolve = createProjectScopeResolver({
      groups: buildProjectGroups({ projects: renamed, settings }),
      projects: renamed,
      connectedEnvironmentIds: [local, remote],
    });
    const selected = resolve(projectSelection(state));
    expect(selected.projectKeys).toEqual([appKey, websiteKey]);
    expect(selected.projectRefs).toEqual([
      scopeProjectRef(local, app.id),
      scopeProjectRef(remote, clone.id),
      scopeProjectRef(local, earlier.id),
      scopeProjectRef(remote, website.id),
    ]);
    expect(resolve({ kind: "all" }).projectRefs).toHaveLength(5);
  });

  it("retains an unavailable selection through cached, missing, reconnected and archived snapshots", () => {
    const profile = { ...work, projectKeys: [websiteKey, "missing"] };
    function resolve(snapshot: typeof projects, connectedEnvironmentIds: (typeof local)[]) {
      return createProjectScopeResolver({
        groups: buildProjectGroups({ projects: snapshot, settings }),
        projects: snapshot,
        connectedEnvironmentIds,
      })({ kind: "profile", profile });
    }
    for (const scope of [
      resolve(projects, [local]),
      resolve([app], [local, remote]),
      resolve([app, { ...website, archivedAt: website.updatedAt }], [local, remote]),
    ]) {
      expect(scope).toEqual({
        kind: "profile",
        projectKeys: [],
        scopedProjectKeys: new Set(),
        projectRefs: [],
        unavailableProjectKeys: [websiteKey, "missing"],
      });
    }
    expect(resolve(projects, [local, remote])).toMatchObject({
      kind: "profile",
      projectKeys: [websiteKey],
      unavailableProjectKeys: ["missing"],
      projectRefs: [scopeProjectRef(remote, website.id)],
    });
    expect(profile.projectKeys).toEqual([websiteKey, "missing"]);
  });

  it("keeps an intentionally empty profile distinct from all projects", () => {
    const resolve = createProjectScopeResolver({
      groups: buildProjectGroups({ projects, settings }),
      projects,
      connectedEnvironmentIds: [local],
    });
    expect(resolve({ kind: "all" }).scopedProjectKeys).toBeNull();
    expect(resolve(projectSelection(state))).toMatchObject({
      projectRefs: [scopeProjectRef(local, app.id)],
      unavailableProjectKeys: [websiteKey],
    });
    expect(
      resolve({ kind: "profile", profile: { ...work, projectKeys: [] } }).scopedProjectKeys,
    ).toEqual(new Set());
  });
});
