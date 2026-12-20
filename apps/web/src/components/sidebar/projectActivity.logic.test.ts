import {
  scopeProjectRef,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId, ProviderInstanceId, RunId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { makeThreadFixture, type ThreadFixtureOverrides } from "../../test-fixtures";
import { createProjectActivitySelector } from "./projectActivity.logic";

const local = scopeProjectRef(EnvironmentId.make("local"), ProjectId.make("app"));
const remote = scopeProjectRef(EnvironmentId.make("remote"), local.projectId);
const website = scopeProjectRef(local.environmentId, ProjectId.make("website"));
const before = "2026-12-19T10:00:00.000Z";
const now = "2026-12-19T11:00:00.000Z";
const later = "2026-12-19T12:00:00.000Z";

const completed = {
  runId: RunId.make("run"),
  status: "completed",
  requestedAt: before,
  startedAt: before,
  completedAt: now,
  assistantMessageId: null,
} as const;

function runtime(status: "running" | "failed") {
  return {
    status,
    activeRunId: null,
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerName: null,
    lastError: null,
    updatedAt: now,
  };
}

function thread(id: string, overrides: ThreadFixtureOverrides = {}) {
  return makeThreadFixture({ ...local, id: ThreadId.make(id), runtime: null, ...overrides });
}

function index(
  threads: readonly EnvironmentThreadShell[],
  overrides: Partial<Parameters<typeof createProjectActivitySelector>[0]> = {},
) {
  return createProjectActivitySelector({
    threads,
    now,
    delegatedUnderParent: new Set(),
    localLastVisitedAtById: {},
    ...overrides,
  });
}

describe("project activity", () => {
  it("keeps identical ids on different hosts distinct and counts overlapping groups once per view", () => {
    const approval = thread("same", { hasPendingApprovals: true, runtime: runtime("running") });
    const reply = thread("same", { ...remote, latestRun: completed });
    const select = index(
      [reply, approval, thread("web", { ...website, hasPendingUserInput: true }), approval],
      {
        localLastVisitedAtById: {
          [scopedThreadKey(scopeThreadRef(local.environmentId, approval.id))]: later,
          [scopedThreadKey(scopeThreadRef(remote.environmentId, reply.id))]: before,
        },
      },
    );

    const app = select(new Set([remote, local, { ...local }]));
    expect(app.indicator).toBe("attention");
    expect(app.counts).toMatchObject({ approval: 1, input: 0, unread: 1, working: 0 });
    expect(app.destinations).toEqual([
      {
        kind: "unread",
        indicator: "unread",
        projectRef: remote,
        threadRef: scopeThreadRef(remote.environmentId, reply.id),
      },
      {
        kind: "approval",
        indicator: "attention",
        projectRef: local,
        threadRef: scopeThreadRef(local.environmentId, approval.id),
      },
    ]);
    expect(select([remote]).indicator).toBe("unread");
    expect(select([website, local]).counts).toMatchObject({ approval: 1, input: 1, unread: 0 });
    expect(select(null).destinations).toHaveLength(3);
    expect(select([])).toMatchObject({ destinations: [], indicator: null });
    expect(select([{ ...remote, projectId: website.projectId }])).toEqual(select([]));
  });

  it("uses the listed parent for a delegated approval, and the task itself when the parent leaves", () => {
    const parent = thread("parent", { pendingSubagentRequest: "approval", snoozedUntil: later });
    const parentRef = scopeThreadRef(local.environmentId, parent.id);
    const task = thread("task", {
      ...remote,
      delegatedFrom: { ...parentRef, title: parent.title },
      hasPendingApprovals: true,
    });
    const taskRef = scopeThreadRef(remote.environmentId, task.id);
    const select = index([task, parent], { delegatedUnderParent: new Set([threadKey(taskRef)]) });
    expect(select(null).destinations).toEqual([
      { threadRef: parentRef, projectRef: local, kind: "approval", indicator: "attention" },
    ]);
    expect(select([remote]).destinations).toEqual([]);
    const orphan = index([task, { ...parent, archivedAt: now }]);
    expect(orphan([remote]).destinations).toMatchObject([{ threadRef: taskRef, kind: "approval" }]);
  });

  it("ignores folded, live and settled nested rows, Bot Home and removed or parked threads", () => {
    const parent = thread("parent", { runtime: runtime("running") });
    const lineage = {
      rootThreadId: parent.id,
      parentThreadId: parent.id,
      relationshipToParent: "subagent",
    } as const;
    const select = index([
      parent,
      thread("live", { lineage, runtime: runtime("running") }),
      thread("done", { lineage, latestRun: completed, lastVisitedAt: before }),
      thread("settled", { lineage, settledOverride: "settled", runtime: runtime("failed") }),
      thread("home", {
        bot: { id: "scout", home: true, revision: 1, projectId: null },
        hasPendingUserInput: true,
      }),
      thread("deleted", { deletedAt: now, hasPendingApprovals: true }),
      thread("archived", { archivedAt: now, hasPendingApprovals: true }),
      thread("parked", { settledOverride: "settled", latestRun: completed, lastVisitedAt: before }),
    ]);
    expect(select(null).destinations).toMatchObject([
      { kind: "working", threadRef: { threadId: parent.id } },
    ]);
  });

  it("follows completion, read, mark unread and failure, preferring server visits over the local fallback", () => {
    const row = thread("thread", { lastVisitedAt: before, latestRun: completed });
    const localLastVisitedAtById = {
      [scopedThreadKey(scopeThreadRef(local.environmentId, row.id))]: later,
    };
    const indicator = (overrides: ThreadFixtureOverrides) =>
      index([{ ...row, ...overrides }], { localLastVisitedAtById })(null).indicator;
    expect(indicator({ runtime: runtime("running") })).toBe("working");
    expect(indicator({})).toBe("unread");
    expect(indicator({ lastVisitedAt: now })).toBeNull();
    expect(indicator({ lastVisitedAt: before })).toBe("unread");
    const failure = {
      runtime: runtime("failed"),
      latestRun: { ...completed, status: "failed" },
    } as const;
    expect(indicator(failure)).toBe("failed");
    expect(indicator({ ...failure, lastVisitedAt: later })).toBeNull();
    expect(indicator({ ...failure, lastVisitedAt: null })).toBe("failed");
  });

  it("suppresses snoozed completions and old questions until wake, while new requests and failures break through", () => {
    const sleeping = thread("sleeping", {
      snoozedAt: before,
      snoozedUntil: later,
      lastVisitedAt: before,
      latestRun: completed,
    });
    const summary = (overrides: ThreadFixtureOverrides, clock = now) =>
      index([{ ...sleeping, ...overrides }], { now: clock })(null);
    expect(summary({}).indicator).toBeNull();
    expect(summary({ hasPendingUserInput: true, pendingUserInputAt: before }).indicator).toBeNull();
    expect(summary({ hasPendingUserInput: true, pendingUserInputAt: now }).counts.input).toBe(1);
    expect(summary({ hasPendingApprovals: true }).counts.approval).toBe(1);
    expect(
      summary({ runtime: runtime("failed"), latestRun: { ...completed, status: "failed" } })
        .indicator,
    ).toBe("failed");
    expect(summary({}, later)).toMatchObject({
      indicator: "attention",
      counts: { woke: 1, unread: 0 },
    });
    expect(summary({ lastVisitedAt: later }, later).indicator).toBeNull();
    expect(summary({ snoozedUntil: null }).indicator).toBe("unread");
  });

  it("prioritizes requests, failures, unread replies and working rows in that order", () => {
    const rows = [
      thread("running", { runtime: runtime("running") }),
      thread("reply", { latestRun: completed, lastVisitedAt: before }),
      thread("failed", { runtime: runtime("failed") }),
      thread("guest", { pendingGuestMessageCount: 2 }),
      thread("limited", { runtime: { ...runtime("failed"), lastErrorClass: "usage_limit" } }),
    ];
    expect(rows.map((_, i) => index(rows.slice(0, i + 1))(null).indicator)).toEqual([
      "working",
      "unread",
      "failed",
      "attention",
      "attention",
    ]);
    expect(index(rows)(null).counts).toMatchObject({
      request: 1,
      limited: 1,
      failed: 1,
      unread: 1,
      working: 1,
    });
  });

  it("never re-reads shells while selecting overlapping scopes in a large project list", () => {
    let reads = 0;
    const projects = Array.from({ length: 1000 }, (_, i) =>
      scopeProjectRef(local.environmentId, ProjectId.make(String(i))),
    );
    const threads = projects.map((project, i) => ({
      ...thread(String(i), project),
      get hasPendingApprovals() {
        reads++;
        return true;
      },
    }));
    const select = index(threads);
    for (let i = 0; i < projects.length; i += 10) {
      expect(select(projects.slice(i, i + 20)).counts.approval).toBe(
        Math.min(20, projects.length - i),
      );
    }
    expect(select(null).destinations).toHaveLength(projects.length);
    expect(reads).toBe(projects.length);
  });
});
