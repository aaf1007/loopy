import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { resolveWorkProjectGroup, workSearchFromUrl } from "./workSearch";

const ref = (environmentId: string, projectId: string) => ({
  environmentId: EnvironmentId.make(environmentId),
  projectId: ProjectId.make(projectId),
});
const groups = [
  { key: "a", memberProjectRefs: [ref("local", "a")] },
  { key: "b", memberProjectRefs: [ref("local", "b"), ref("remote", "b-copy")] },
];

describe("resolveWorkProjectGroup", () => {
  it("finds the group holding the named project, on any machine", () => {
    expect(resolveWorkProjectGroup(groups, { env: "remote", project: "b-copy" })?.key).toBe("b");
  });

  it("falls back to the first group for a missing or unknown project", () => {
    expect(resolveWorkProjectGroup(groups, {})?.key).toBe("a");
    expect(resolveWorkProjectGroup(groups, { env: "local", project: "gone" })?.key).toBe("a");
    expect(resolveWorkProjectGroup([], {})).toBeNull();
  });
});

describe("workSearchFromUrl", () => {
  it("keeps the project and board view, and drops anything else", () => {
    expect(workSearchFromUrl({ env: "local", project: "a", view: "board", run: "x" })).toEqual({
      env: "local",
      project: "a",
      view: "board",
    });
    expect(workSearchFromUrl({ view: "grid", project: 42 })).toEqual({
      env: undefined,
      project: undefined,
      view: undefined,
    });
  });
});
