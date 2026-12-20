import { EnvironmentId, ProjectId } from "@t3tools/contracts";

import type { EnvironmentProject } from "./models.ts";
import {
  deriveLogicalProjectKeyFromSettings,
  type ProjectGroupingSettings,
} from "./projectGrouping.ts";
import type { ProjectProfile } from "./projectProfiles.ts";

export function projectProfileFixtures() {
  const local = EnvironmentId.make("local");
  const remote = EnvironmentId.make("remote");
  const settings: ProjectGroupingSettings = {
    sidebarProjectGroupingMode: "repository",
    sidebarProjectGroupingOverrides: {},
  };
  function project(environmentId: EnvironmentId, name: string): EnvironmentProject {
    return {
      environmentId,
      id: ProjectId.make(name),
      title: name,
      workspaceRoot: "/work/" + name,
      repositoryIdentity: {
        canonicalKey: "github.com/example/" + name,
        locator: {
          source: "git-remote",
          remoteName: "origin",
          remoteUrl: "https://github.com/example/" + name + ".git",
        },
      },
      defaultModelSelection: null,
      scripts: [],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
  }
  const app = project(local, "loopy");
  const clone = project(remote, "loopy");
  const archived = {
    ...clone,
    id: ProjectId.make("old"),
    workspaceRoot: "/old/loopy",
    archivedAt: "2026-01-02T00:00:00.000Z",
  };
  const website = project(remote, "website");
  const personal = project(local, "personal");
  const appKey = deriveLogicalProjectKeyFromSettings(app, settings);
  const websiteKey = deriveLogicalProjectKeyFromSettings(website, settings);
  const personalKey = deriveLogicalProjectKeyFromSettings(personal, settings);
  const work: ProjectProfile = {
    id: "work",
    name: "Loopy",
    color: "blue",
    projectKeys: [appKey, websiteKey],
  };
  const home: ProjectProfile = {
    id: "home",
    name: "Personal",
    color: "green",
    projectKeys: [websiteKey, personalKey],
  };
  return {
    local,
    remote,
    settings,
    app,
    clone,
    archived,
    website,
    personal,
    projects: [app, clone, archived, website, personal],
    appKey,
    websiteKey,
    personalKey,
    work,
    home,
  };
}
