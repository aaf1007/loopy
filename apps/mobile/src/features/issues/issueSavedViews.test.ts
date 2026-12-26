import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { issueViewMatches, issueViewProject, type IssueSavedViewScope } from "./issueSavedViews";

const everyProject: IssueSavedViewScope = {
  query: "",
  state: "open",
  involvement: "assigned",
  sort: "updated",
  labels: ["bug"],
  assignee: null,
};
const oneProject: IssueSavedViewScope = {
  ...everyProject,
  projectId: ProjectId.make("p1"),
  projectEnvironmentId: EnvironmentId.make("env-1"),
};

it("reads a view saved before the project filter as every project", () => {
  expect(issueViewProject(everyProject)).toBeNull();
  expect(issueViewProject(oneProject)).toEqual({ environmentId: "env-1", projectId: "p1" });
  // What the screen passes while no project is picked.
  const nonePicked = { ...everyProject, projectId: undefined, projectEnvironmentId: undefined };
  expect(issueViewMatches(everyProject, nonePicked)).toBe(true);
  expect(issueViewMatches(everyProject, oneProject)).toBe(false);
  // Updating a saved view lays the screen's filters over it, which has to drop its project.
  expect(issueViewProject({ ...oneProject, ...nonePicked })).toBeNull();
});
