import {
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type ThreadPullRequestLink,
  type ThreadPullRequestSnapshot,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { leadSources, leadWorkPriority, leadWorkStatus } from "./threadLeads.ts";
import type { ThreadRuntimeSummary } from "./models.ts";
import {
  groupWorkThreads,
  isWorkThread,
  resolveThreadWorkGroup,
  type WorkGroup,
} from "./workGroups.ts";

const at = "2026-12-01T00:00:00.000Z";
const runId = RunId.make("run-1");

function runtime(
  status: ThreadRuntimeSummary["status"],
  overrides: Partial<ThreadRuntimeSummary> = {},
): ThreadRuntimeSummary {
  return {
    status,
    activeRunId: null,
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: "Codex",
    lastError: null,
    updatedAt: at,
    ...overrides,
  };
}

function pullRequest(
  snapshot: Partial<ThreadPullRequestSnapshot> | null,
  number = 1,
): ThreadPullRequestLink {
  return {
    host: "github.com",
    repository: "acme/app",
    number,
    url: `https://github.com/acme/app/pull/${number}`,
    source: "created",
    linkedAt: at,
    stack: null,
    snapshot:
      snapshot === null
        ? null
        : {
            state: "open",
            title: "Change",
            headBranch: "feature",
            baseBranch: "main",
            isDraft: false,
            updatedAt: at,
            syncedAt: at,
            ...snapshot,
          },
  };
}

type Thread = Parameters<typeof resolveThreadWorkGroup>[0];

function thread(overrides: Partial<Thread> = {}): Thread {
  return {
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    pendingGuestMessageCount: 0,
    interactionMode: "default",
    hasActionableProposedPlan: false,
    latestRun: {
      runId,
      status: "completed",
      requestedAt: at,
      startedAt: at,
      completedAt: at,
      assistantMessageId: null,
    },
    runtime: runtime("completed"),
    pendingBackgroundTasks: [],
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: ThreadId.make("t") },
    settledOverride: null,
    pullRequests: [],
    ...overrides,
  };
}

const subagentLineage = {
  parentThreadId: ThreadId.make("parent"),
  relationshipToParent: "subagent" as const,
  rootThreadId: ThreadId.make("parent"),
};
const failedRun = { ...thread().latestRun!, status: "failed" as const };

const cases: ReadonlyArray<readonly [string, Partial<Thread>, WorkGroup]> = [
  ["a finished turn with checks running", { checkout: "checking" }, "working"],
  ["a checkout regression", { checkout: "failed" }, "failed"],
  ["a private result to review", { checkout: "review" }, "needs-you"],
  ["an obsolete checkout result", { checkout: "stale" }, "needs-you"],
  ["an explicitly settled checkout", { checkout: "failed", settledOverride: "settled" }, "done"],
  ["an approval during checkout", { checkout: "checking", hasPendingApprovals: true }, "needs-you"],
  ["a later turn in progress", { checkout: "review", runtime: runtime("running") }, "working"],
  ["a pending approval", { hasPendingApprovals: true }, "needs-you"],
  ["a subagent's approval", { pendingSubagentRequest: "approval" }, "needs-you"],
  ["a question", { hasPendingUserInput: true }, "needs-you"],
  [
    "a subagent's question, which its coordinator answers",
    { hasPendingUserInput: true, lineage: subagentLineage },
    "working",
  ],
  [
    "a subagent asking for approval",
    { hasPendingApprovals: true, lineage: subagentLineage },
    "needs-you",
  ],
  ["a guest request", { pendingGuestMessageCount: 1 }, "needs-you"],
  ["a usage limit", { runtime: runtime("failed", { lastErrorClass: "usage_limit" }) }, "needs-you"],
  ["a plan to accept", { interactionMode: "plan", hasActionableProposedPlan: true }, "needs-you"],
  [
    "a plan still being written",
    {
      interactionMode: "plan",
      hasActionableProposedPlan: true,
      runtime: runtime("running", { activeRunId: runId }),
      latestRun: { ...thread().latestRun!, status: "running" },
    },
    "working",
  ],
  ["a running thread", { runtime: runtime("running") }, "working"],
  ["a queued thread", { runtime: runtime("queued") }, "working"],
  [
    "background work holding the thread",
    {
      runtime: runtime("idle"),
      pendingBackgroundTasks: [{ taskId: "review", kind: "subagent" }],
    },
    "working",
  ],
  ["a finished run left idle", { runtime: runtime("idle") }, "done"],
  [
    "a dev server it does not wait on",
    { runtime: runtime("idle"), pendingBackgroundTasks: [{ taskId: "dev", kind: "command" }] },
    "done",
  ],
  [
    "a settled thread left idle",
    { runtime: runtime("idle"), settledOverride: "settled", pullRequests: [pullRequest({})] },
    "done",
  ],
  ["a failed run", { runtime: runtime("failed"), latestRun: failedRun }, "failed"],
  [
    "a settled failure",
    { runtime: runtime("failed"), latestRun: failedRun, settledOverride: "settled" },
    "done",
  ],
  ["a finished thread with no pull request", {}, "done"],
  ["an interrupted thread", { runtime: runtime("interrupted") }, "done"],
  ["a thread with no runs", { latestRun: null, runtime: null }, "done"],
  [
    "an approved, green pull request",
    {
      pullRequests: [
        pullRequest({
          reviewDecision: "approved",
          checksState: "passing",
          mergeability: "mergeable",
        }),
      ],
    },
    "ready-to-merge",
  ],
  [
    "a pull request without required reviews or CI",
    {
      pullRequests: [
        pullRequest({ reviewDecision: null, checksState: null, mergeability: "unknown" }),
      ],
    },
    "ready-to-merge",
  ],
  [
    "a pull request waiting on review",
    { pullRequests: [pullRequest({ reviewDecision: "review-required" })] },
    "ready-for-review",
  ],
  [
    "a pull request with checks running",
    { pullRequests: [pullRequest({ checksState: "pending" })] },
    "ready-for-review",
  ],
  ["a draft pull request", { pullRequests: [pullRequest({ isDraft: true })] }, "ready-for-review"],
  [
    "a pull request that needs a rebase",
    { pullRequests: [pullRequest({ rebaseRequired: true })] },
    "ready-for-review",
  ],
  ["a pull request not synced yet", { pullRequests: [pullRequest(null)] }, "ready-for-review"],
  [
    "a pull request with changes requested",
    { pullRequests: [pullRequest({ reviewDecision: "changes-requested" })] },
    "needs-you",
  ],
  [
    "a conflicting pull request",
    { pullRequests: [pullRequest({ mergeability: "conflicting" })] },
    "needs-you",
  ],
  [
    "a pull request with failing checks",
    { pullRequests: [pullRequest({ checksState: "failing" })] },
    "failed",
  ],
  ["a merged pull request", { pullRequests: [pullRequest({ state: "merged" })] }, "done"],
  ["a closed pull request", { pullRequests: [pullRequest({ state: "closed" })] }, "done"],
  [
    "a settled thread with an open pull request",
    { settledOverride: "settled", pullRequests: [pullRequest({ reviewDecision: "approved" })] },
    "done",
  ],
  [
    "a working thread with a ready pull request",
    { runtime: runtime("running"), pullRequests: [pullRequest({ reviewDecision: "approved" })] },
    "working",
  ],
  [
    "a merged pull request with a newer open one",
    {
      pullRequests: [
        pullRequest({ state: "merged" }, 1),
        pullRequest({ checksState: "failing" }, 2),
      ],
    },
    "failed",
  ],
];

describe("resolveThreadWorkGroup", () => {
  it.each(cases)("puts %s in its group", (_name, overrides, group) => {
    expect(resolveThreadWorkGroup(thread(overrides))).toBe(group);
  });
});

describe("isWorkThread", () => {
  const base = { archivedAt: null, deletedAt: null, lineage: thread().lineage };
  it("lists threads and subagents, never side chats, workflow steps, Homes, or archived threads", () => {
    expect(isWorkThread(base)).toBe(true);
    const bot = { id: "bot-scout", revision: 1, projectId: null };
    expect(isWorkThread({ ...base, bot: { ...bot, home: false } })).toBe(true);
    expect(isWorkThread({ ...base, bot: { ...bot, home: true } })).toBe(false);
    expect(isWorkThread({ ...base, lineage: subagentLineage })).toBe(true);
    expect(isWorkThread({ ...base, lineage: { ...base.lineage, sideChat: true } })).toBe(false);
    expect(isWorkThread({ ...base, lineage: { ...base.lineage, workflowStep: true } })).toBe(false);
    expect(isWorkThread({ ...base, archivedAt: at })).toBe(false);
    expect(isWorkThread({ ...base, deletedAt: at })).toBe(false);
  });
});

describe("groupWorkThreads", () => {
  it("groups listed threads, newest first, with every group present", () => {
    const row = (id: string, updatedAt: string, overrides: Partial<Thread> = {}) => ({
      ...thread(overrides),
      id,
      updatedAt,
      archivedAt: null,
      deletedAt: null,
    });
    const groups = groupWorkThreads([
      row("old", "2026-12-01T00:00:00.000Z"),
      row("new", "2026-12-02T00:00:00.000Z"),
      row("asking", "2026-12-01T00:00:00.000Z", { hasPendingApprovals: true }),
      { ...row("archived", "2026-12-03T00:00:00.000Z"), archivedAt: at },
    ]);
    expect(groups.done.map((entry) => entry.id)).toEqual(["new", "old"]);
    expect(groups["needs-you"].map((entry) => entry.id)).toEqual(["asking"]);
    expect(groups.working).toEqual([]);
    expect(groups["ready-to-merge"]).toEqual([]);
  });
});

it("orders Lead decisions and failed checks before progress, leaving absent evidence unknown", () => {
  const statuses = [
    thread({ runtime: runtime("running") }),
    thread({ latestRun: null }),
    thread({ pullRequests: [pullRequest({ checksState: "failing" })] }),
    thread({ pullRequests: [pullRequest(null)] }),
    thread({ hasPendingUserInput: true, hasPendingApprovals: true }),
  ].map(leadWorkStatus);
  expect(statuses.sort((a, b) => leadWorkPriority(a) - leadWorkPriority(b))).toEqual([
    "needs-you",
    "checks-failed",
    "working",
    "unknown",
    "unknown",
  ]);
});

it("points user-only requests at the agent while leaving coordinator questions alone", () => {
  const agent = thread({ lineage: subagentLineage, hasPendingUserInput: true });
  expect(leadWorkStatus(agent)).toBe("working");
  expect(leadWorkStatus({ ...agent, source: { pendingRuntimeRequest: { userOnly: true } } })).toBe(
    "needs-you",
  );
});

it("routes a Lead's rollup to the live child in the owning host and project", () => {
  const environmentId = EnvironmentId.make("home");
  const projectId = ProjectId.make("project");
  const owner = {
    ...thread({ pendingSubagentRequest: "user_input" }),
    environmentId,
    projectId,
    id: ThreadId.make("parent"),
    archivedAt: null,
    deletedAt: null,
  };
  const child = {
    ...owner,
    ...thread({ hasPendingUserInput: true, lineage: subagentLineage }),
    id: ThreadId.make("child"),
    source: { pendingRuntimeRequest: { userOnly: true } },
  };
  const link = { ...owner, ...thread(), id: ThreadId.make("another") };
  const lead = {
    threadId: owner.id,
    projectId,
    linkedThreadIds: [link.id],
    goal: "Launch",
    revision: 1,
    completed: false,
  };
  const result = leadSources(environmentId, lead, [
    owner,
    link,
    child,
    { ...child, environmentId: EnvironmentId.make("remote") },
    { ...child, projectId: ProjectId.make("other") },
  ]);
  expect(result.statusRows.map((row) => row.id)).toEqual([child.id, link.id]);
  expect(result.missing).toEqual([]);
  const unavailable = leadSources(environmentId, lead, [owner, { ...child, archivedAt: at }]);
  expect(unavailable.statusRows.map((row) => row.id)).toEqual([owner.id]);
  expect(unavailable.missing).toEqual([link.id]);
});
