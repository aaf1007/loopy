import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { makeThreadFixture, type ThreadFixtureOverrides } from "../../test-fixtures";
import { buildInboxActivity, orderInbox } from "./inboxActivity";

const environmentId = EnvironmentId.make("local");
const projectId = ProjectId.make("repo");
const project = { environmentId, id: projectId, workspaceRoot: "/repo" };
const projects = new Map([["local:repo", project]]);
const running = {
  status: "running",
  activeRunId: null,
  providerInstanceId: ProviderInstanceId.make("codex"),
  providerName: "Codex",
  lastError: null,
  updatedAt: "2026-01-01T00:00:00.000Z",
} as const;
function thread(id: string, overrides: ThreadFixtureOverrides = {}, parent?: string) {
  return makeThreadFixture({
    environmentId,
    projectId,
    id: ThreadId.make(id),
    runtime: null,
    ...(parent
      ? {
          lineage: {
            rootThreadId: ThreadId.make("root"),
            parentThreadId: ThreadId.make(parent),
            relationshipToParent: "subagent" as const,
          },
        }
      : {}),
    ...overrides,
  });
}

it("keeps an approval above work and returns finished threads to send order", () => {
  const first = thread("first", { latestUserAuthoredMessageAt: "2026-03-01T00:00:00Z" });
  const finished = thread("finished", {
    latestUserAuthoredMessageAt: "2026-02-01T00:00:00Z",
    updatedAt: "2026-03-02T00:00:00Z",
  });
  const request = thread("request", {
    hasPendingApprovals: true,
    latestUserAuthoredMessageAt: "2026-01-01T00:00:00Z",
  });
  const list = [finished, first, request];
  expect(orderInbox(list, buildInboxActivity(list, projects, new Set())).map((t) => t.id)).toEqual([
    "request",
    "first",
    "finished",
  ]);
});

it("rolls up nested work and requests, skipping settled siblings and waiting coordinators", () => {
  const root = thread("root", { runtime: running, blockedOnThreadWait: true });
  const child = thread("child", {}, "root");
  const nested = thread("nested", { runtime: running, worktreePath: "/other" }, "child");
  const pending = thread("pending", { hasPendingApprovals: true }, "child");
  const settled = thread("settled", { settledOverride: "settled", worktreePath: "/third" }, "root");
  const index = buildInboxActivity([root, child, nested, settled, pending], projects, new Set());
  expect(index.get("local:root")).toMatchObject({
    agents: 3,
    running: 1,
    needsYou: true,
    worktrees: 2,
    working: true,
  });
  expect(index.get("local:child")).toMatchObject({
    runningChildren: 1,
    needsYou: true,
    working: true,
  });
});

it("shares paths only inside the same environment and project, regardless of branch", () => {
  const other = EnvironmentId.make("other");
  const remote = thread("one", { environmentId: other, runtime: running, branch: "main" });
  const pending = thread("question", { hasPendingUserInput: true });
  const a = thread("one", { runtime: running, branch: "main" });
  const b = thread("two", { runtime: running, branch: "old", worktreePath: "/repo/" });
  const linked = thread("linked", { runtime: running, branch: "main", worktreePath: "/worktree" });
  const index = buildInboxActivity(
    [a, b, remote, pending, linked],
    new Map([...projects, ["other:repo", { ...project, environmentId: other }]]),
    new Set(),
  );
  expect(index.get("local:one")?.shared.map((t) => t.id)).toEqual(["one", "two"]);
  expect(index.get("other:one")?.shared).toEqual([]);
  expect(index.get("local:linked")?.shared).toEqual([]);
  expect(index.get("local:question")?.shared).toEqual([]);
});

it("includes a remote delegate only when the sidebar groups it under this parent", () => {
  const root = thread("root");
  const remote = thread("agent", {
    environmentId: EnvironmentId.make("remote"),
    delegatedFrom: { environmentId, threadId: root.id, title: root.title },
    runtime: running,
  });
  const list = [root, remote];
  const grouped = buildInboxActivity(list, projects, new Set(["remote:agent"]));
  expect(grouped.get("local:root")).toMatchObject({ working: true, runningChildren: 1 });
  const separate = buildInboxActivity(list, projects, new Set());
  expect(separate.get("local:root")).toMatchObject({ working: false, runningChildren: 0 });
});
