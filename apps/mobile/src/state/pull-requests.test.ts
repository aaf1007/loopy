import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

vi.mock("../connection/runtime", () => ({ connectionAtomRuntime: {} }));

import { filesViewedReadsKey } from "./pull-requests";

it("counts viewed-files reads under one key whatever order the reference's fields came in", () => {
  const environmentId = EnvironmentId.make("environment");
  const projectId = ProjectId.make("project");
  const screen = { projectId, repository: "acme/web", number: 1, host: "github.com" };
  const answered = { projectId, host: "github.com", repository: "acme/web", number: 1 };
  expect(filesViewedReadsKey({ environmentId, input: answered })).toBe(
    filesViewedReadsKey({ environmentId, input: screen }),
  );
});
