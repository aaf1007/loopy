import type { EnvironmentIssueEntry } from "@t3tools/client-runtime/issue-list";
import {
  EnvironmentId,
  IssueQueueNodeId,
  IssueTrackerKind,
  ProjectId,
  type IssueQueuePreviewNode,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { canJoinQueue, queueIssueName, queuePreviewInput, queueSteps } from "./issueQueue.logic";

const id = (number: number) => IssueQueueNodeId.make(`owner/repo#${number}`);

const entry = (
  key: string,
  change: Partial<EnvironmentIssueEntry> = {},
): EnvironmentIssueEntry => ({
  environmentId: EnvironmentId.make("environment"),
  projectId: ProjectId.make("project"),
  projectTitle: "Project",
  tracker: IssueTrackerKind.make("github"),
  host: "github.com",
  scope: "owner/repo",
  key,
  displayKey: `#${key}`,
  title: `Issue ${key}`,
  url: `https://github.com/owner/repo/issues/${key}`,
  state: { category: "open", name: "Open" },
  author: null,
  assignees: [],
  labels: [],
  commentCount: 0,
  createdAt: "2026-09-01T00:00:00Z",
  updatedAt: "2026-09-01T00:00:00Z",
  closedAt: null,
  ...change,
});

const node = (number: number, waitsFor: ReadonlyArray<number> = []): IssueQueuePreviewNode => ({
  id: id(number),
  key: String(number),
  displayKey: `#${number}`,
  title: `Issue ${number}`,
  url: `https://github.com/owner/repo/issues/${number}`,
  state: { category: "open", name: "Open" },
  queued: true,
  waitsFor: waitsFor.map(id),
  waiting: null,
});

const shape = (nodes: ReadonlyArray<IssueQueuePreviewNode>) =>
  queueSteps(nodes).map((step) => step.map(({ key }) => key));

describe("canJoinQueue", () => {
  it.each([
    ["an open issue of the same repository", entry("2"), true],
    ["the same repository in other letters", entry("2", { scope: "Owner/Repo" }), true],
    [
      "a closed issue",
      entry("2", { state: { category: "closed", name: "Closed", closeReason: "completed" } }),
      false,
    ],
    ["another repository", entry("2", { scope: "owner/other" }), false],
    ["another server", entry("2", { environmentId: EnvironmentId.make("other") }), false],
    ["another project", entry("2", { projectId: ProjectId.make("other") }), false],
  ])("%s", (_, candidate, allowed) => {
    expect(canJoinQueue([entry("1")], candidate)).toBe(allowed);
  });
});

describe("queueSteps", () => {
  it("puts each issue after everything it waits for", () => {
    expect(shape([node(3, [1, 2]), node(1), node(2), node(4, [3])])).toEqual([
      ["1", "2"],
      ["3"],
      ["4"],
    ]);
  });

  it("does not hold an issue back for one outside the queue", () => {
    expect(shape([node(1, [9]), { ...node(9), queued: false }])).toEqual([["1"]]);
  });

  it("still lists the issues of a cycle", () => {
    expect(shape([node(1), node(2, [3]), node(3, [2])])).toEqual([["1"], ["2", "3"]]);
  });
});

it("sends only the links the user changed, so the rest come from the tracker", () => {
  expect(queuePreviewInput([entry("1"), entry("2")], { "2": [id(1)] }, "release")).toEqual({
    projectId: "project",
    tracker: "github",
    host: "github.com",
    scope: "owner/repo",
    issues: [{ key: "1" }, { key: "2", waitsFor: [id(1)] }],
    baseBranch: "release",
  });
});

it("names the repository only for an issue from another one", () => {
  expect(queueIssueName(id(12), "Owner/Repo")).toBe("#12");
  expect(queueIssueName(IssueQueueNodeId.make("owner/other#12"), "owner/repo")).toBe(
    "owner/other#12",
  );
});
