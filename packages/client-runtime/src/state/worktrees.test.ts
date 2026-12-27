import { assert, it } from "@effect/vitest";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import {
  getOrphanedWorktreePathForThread,
  groupWorktreeThreads,
  sharedCheckout,
  staleInventoryTargets,
  unsettledCheckoutThreads,
} from "./worktrees.ts";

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
  assert.equal(result.shown.length, 3);
  assert.equal(new Set(result.shown.map((group) => group.key)).size, 3);
  assert.deepEqual(
    result.inactive.map((group) => [group.head, group.threads.length]),
    [["bbb", 0]],
  );
  const topic = result.shown.find((group) => group.branch === "renamed");
  assert.equal(topic?.threads.length, 2);
  assert.deepEqual(topic?.drafts, [conversation]);
  assert.equal(result.shown.find((group) => group.path === "/wt/gone")?.availability, "missing");
  assert.equal(
    result.shown.find((group) => group.project.environmentId === remote)?.availability,
    "unknown",
  );
});

it("shows checkouts with unsettled, drafted or open work and leaves the rest inactive", () => {
  const projectId = ProjectId.make("loopy");
  const local = EnvironmentId.make("local");
  const remote = EnvironmentId.make("remote");
  const members = [local, remote].map((environmentId) => ({
    environmentId,
    id: projectId,
    workspaceRoot: "/repo",
  }));
  const at = (worktreePath: string, environmentId = local) => ({
    environmentId,
    projectId,
    worktreePath,
    branch: null,
  });
  const shell = (
    worktreePath: string,
    state: { archivedAt?: string; settledOverride?: "settled" | "active" } = {},
  ) => ({ ...at(worktreePath), archivedAt: null, settledOverride: null, ...state });
  const paths = ["/wt/active", "/wt/pinned", "/wt/draft", "/wt/snoozed", "/wt/open"];
  const idle = ["/wt/archived", "/wt/remote", "/wt/settled"];
  const unsettled = unsettledCheckoutThreads([
    shell("/wt/snoozed"),
    shell("/wt/settled", { settledOverride: "settled" }),
    shell("/wt/archived", { archivedAt: "2026-12-01T00:00:00.000Z" }),
  ]);
  const result = groupWorktreeThreads({
    members,
    inventory: new Map([
      [
        "local:loopy",
        [
          { path: "/repo", isProjectRoot: true, branch: "main", head: null },
          ...[...paths, ...idle].map((path) => ({
            path,
            isProjectRoot: false,
            branch: path.slice(4),
            head: null,
          })),
        ],
      ],
    ]),
    threads: [at("/wt/active")],
    shelfThreads: [at("/wt/pinned")],
    drafts: [at("/wt/draft")],
    inUse: [...unsettled, at("/wt/open"), at("/wt/remote", remote), at("/wt/unlisted"), null],
  });
  assert.deepEqual(result.shown.map((group) => group.path).toSorted(), paths.toSorted());
  assert.deepEqual(
    result.inactive.map((group) => group.path),
    idle,
  );
  assert.isTrue(
    result.inactive.every(
      (group) =>
        group.threads.length + group.shelfThreads.length + group.drafts.length === 0 &&
        group.availability === "ready",
    ),
  );
});

it("refreshes only the inventory whose threads changed checkout or branch", () => {
  const projectId = ProjectId.make("loopy");
  const environmentId = EnvironmentId.make("local");
  const targets = [
    { environmentId, projectId, cwd: "/repo" },
    { environmentId, projectId: ProjectId.make("other"), cwd: "/other" },
  ];
  const thread = { environmentId, projectId, worktreePath: "/wt/new", branch: "loopy/tmp" };
  const first = staleInventoryTargets(new Map(), targets, []);
  assert.deepEqual(first.stale, []);
  const launched = staleInventoryTargets(first.signatures, targets, [thread]);
  assert.deepEqual(launched.stale, [targets[0]!]);
  const renamed = staleInventoryTargets(launched.signatures, targets, [
    { ...thread, branch: "loopy/named" },
  ]);
  assert.deepEqual(renamed.stale, [targets[0]!]);
  assert.deepEqual(
    staleInventoryTargets(renamed.signatures, targets, [{ ...thread, branch: "loopy/named" }])
      .stale,
    [],
  );
});

it.each([
  ["its own path", "/wt/a", "/wt/a", null],
  ["a trailing slash", "/wt/a", "/wt/a/", null],
  ["several trailing slashes", "/wt/a", "/wt/a//", null],
  ["another Windows spelling", "C:\\wt\\a", "c:/wt/a/", null],
  ["another case on POSIX", "/wt/A", "/wt/a", "/wt/A"],
  ["another worktree", "/wt/a", "/wt/b", "/wt/a"],
  ["no worktree", "/wt/a", null, "/wt/a"],
])(
  "finds a worktree left behind when the other thread stores %s",
  (_name, worktreePath, otherPath, expected) => {
    const id = ThreadId.make("thread");
    const threads = [
      { id, worktreePath },
      { id: ThreadId.make("other"), worktreePath: otherPath },
    ];
    assert.equal(getOrphanedWorktreePathForThread(threads, id), expected);
  },
);

it("shows an unsettled checkout peer, prioritizes a running one and ignores the open chat", () => {
  const project = {
    id: ProjectId.make("atlas"),
    environmentId: EnvironmentId.make("local"),
    workspaceRoot: "/repo",
  };
  const self = {
    id: ThreadId.make("here"),
    projectId: project.id,
    environmentId: project.environmentId,
    worktreePath: null,
    title: "Here",
    lineage: {
      rootThreadId: ThreadId.make("here"),
      parentThreadId: null,
      relationshipToParent: null,
    },
    archivedAt: null,
    settledOverride: null,
    source: { activityRunStatus: null },
  };
  const another = { ...self, id: ThreadId.make("there"), title: "There" };
  const input = { project, threadId: self.id, worktreePath: null };
  const unrelated = [
    self,
    { ...another, worktreePath: "/wt" },
    { ...another, environmentId: EnvironmentId.make("other") },
    { ...another, projectId: ProjectId.make("other") },
    { ...another, settledOverride: "settled" as const },
    { ...another, archivedAt: "yesterday" },
    {
      ...another,
      lineage: {
        rootThreadId: self.id,
        parentThreadId: self.id,
        relationshipToParent: "subagent" as const,
      },
    },
  ];
  assert.isNull(sharedCheckout({ ...input, threads: unrelated }));
  assert.deepEqual(sharedCheckout({ ...input, threads: [another] }), {
    title: "There",
    busy: false,
  });
  const busy = { ...another, title: "Release", source: { activityRunStatus: "waiting" as const } };
  assert.deepEqual(sharedCheckout({ ...input, threads: [another, busy] }), {
    title: "Release",
    busy: true,
  });
  assert.equal(
    sharedCheckout({ ...input, worktreePath: "/wt", threads: [{ ...busy, worktreePath: "/wt/" }] })
      ?.title,
    "Release",
  );
});
