import { assert, it } from "@effect/vitest";
import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { groupWorktreeThreads } from "./worktrees.ts";

it("distinguishes physical checkouts across hosts and keeps root, detached, empty and unavailable rows", () => {
  const id = ProjectId.make("loopy");
  const local = EnvironmentId.make("local");
  const remote = EnvironmentId.make("remote");
  const members = [local, remote].map((environmentId) => ({
    environmentId,
    id,
    workspaceRoot: "/repo",
  }));
  const conversation = {
    environmentId: local,
    projectId: id,
    branch: "old",
    worktreePath: "/wt/topic",
  };
  const result = groupWorktreeThreads({
    members,
    inventory: new Map([
      [
        "local:loopy",
        [
          { path: "/repo", isProjectRoot: true, branch: "main", head: "aaa" },
          { path: "/wt/empty", isProjectRoot: false, branch: null, head: "bbb" },
          { path: "/wt/topic", isProjectRoot: false, branch: "renamed", head: "ccc" },
        ],
      ],
    ]),
    threads: [
      { ...conversation, worktreePath: null },
      { ...conversation, worktreePath: "/repo" },
      conversation,
      { ...conversation, worktreePath: "/wt/topic/" },
      { ...conversation, environmentId: remote },
      { ...conversation, worktreePath: "/wt/gone" },
    ],
    drafts: [conversation],
  });
  assert.equal(result.root.threads.length, 2);
  assert.equal(result.worktrees.length, 4);
  assert.equal(new Set(result.worktrees.map((group) => group.key)).size, 4);
  assert.equal(result.worktrees.find((group) => group.head === "bbb")?.threads.length, 0);
  const topic = result.worktrees.find((group) => group.branch === "renamed");
  assert.equal(topic?.threads.length, 2);
  assert.deepEqual(topic?.drafts, [conversation]);
  assert.equal(
    result.worktrees.find((group) => group.path === "/wt/gone")?.availability,
    "missing",
  );
  assert.equal(
    result.worktrees.find((group) => group.project.environmentId === remote)?.availability,
    "unknown",
  );
});
