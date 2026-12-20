import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { projectProfileFixtures } from "@t3tools/client-runtime/state/project-profile-fixtures";
import { RunId, ThreadId, type ThreadPullRequestLink } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { makeThreadFixture } from "../../test-fixtures";
import { catchUp, departure, profileActivity, recapRows } from "./profileCatchUp.logic";

const { local, remote, app } = projectProfileFixtures();
const project = scopeProjectRef(local, app.id);
const time = (second: number) => new Date(Date.UTC(2026, 11, 19, 10, 0, second)).toISOString();
const clock = (second: number) => Date.parse(time(second));

function link(checksState: "passing" | "failing" | null, second: number): ThreadPullRequestLink {
  return {
    host: "github.com",
    repository: "team/repo",
    number: 3,
    url: "https://github.com/team/repo/pull/3",
    source: "manual",
    linkedAt: time(0),
    stack: null,
    snapshot: {
      title: "Run tests",
      state: "open",
      isDraft: false,
      headBranch: "work",
      baseBranch: "main",
      checksState,
      updatedAt: time(0),
      syncedAt: time(second),
    },
  };
}

function finished(id: string, second: number, status: "completed" | "failed" = "completed") {
  return makeThreadFixture({
    ...project,
    id: ThreadId.make(id),
    updatedAt: time(second),
    latestRun: {
      status,
      runId: RunId.make(id),
      requestedAt: time(0),
      startedAt: time(0),
      completedAt: time(second),
      assistantMessageId: null,
    },
  });
}

function facts(threads: readonly EnvironmentThreadShell[], partial = false) {
  return profileActivity({
    projectRefs: [project, project],
    threads,
    partial,
    delegatedUnderParent: new Set(),
    localLastVisitedAtById: {},
    now: time(30),
  });
}

it("baselines the first visit, dates terminal runs once, and keeps live decisions separate", () => {
  const waiting = makeThreadFixture({
    ...project,
    hasPendingApprovals: true,
    pullRequests: [link("passing", 1)],
  });
  const before = facts([finished("old", 1), waiting]);
  expect(catchUp(null, before, clock(2))).toBeNull();
  const away = departure(before, clock(3));
  const done = {
    ...finished("done", 4),
    lastVisitedAt: time(5),
    pullRequests: [link("failing", 5)],
  };
  const after = facts([
    finished("old", 3),
    finished("future", 7),
    { ...finished("other", 4), environmentId: remote },
    waiting,
    done,
    done,
  ]);
  const recap = catchUp(away, after, clock(6))!;
  expect(recapRows(recap, after).rows.map((row) => row.kind)).toEqual([
    "approval",
    "checksFailed",
    "completed",
  ]);
  const resolved = facts([
    { ...waiting, hasPendingApprovals: false, pullRequests: [link("passing", 8)] },
    done,
    finished("later", 9),
  ]);
  const rows = recapRows(recap, resolved).rows;
  expect(rows.map((row) => row.kind)).toEqual(["pullRequest", "completed"]);
  expect(rows.some((row) => row.actionable)).toBe(false);
});

it("ignores a refresh without a change, and never treats a sparse update as a failed check", () => {
  const thread = finished("old", 1);
  const before = facts([{ ...thread, pullRequests: [link("failing", 1)] }]);
  const away = departure(before, clock(2));
  expect(
    catchUp(away, facts([{ ...thread, pullRequests: [link("failing", 3)] }]), clock(4)),
  ).toBeNull();
  const after = facts([{ ...thread, pullRequests: [link(null, 3)] }]);
  expect(recapRows(catchUp(away, after, clock(4))!, after).rows).toMatchObject([
    { kind: "pullRequest", actionable: false },
  ]);
});

it("bounds the latest changes, reports unavailable history, and filters stale destinations", () => {
  const away = departure(facts([]), clock(0));
  const threads = Array.from({ length: 40 }, (_, index) =>
    finished(String(index), index + 1, "failed"),
  );
  const recap = catchUp(away, facts(threads), clock(40))!;
  expect(recap.changes).toHaveLength(12);
  expect(recap.changes[0]).toMatchObject({ kind: "failed", at: clock(40) });
  expect(recap.partial).toBe(true);
  expect(
    recapRows(recap, facts(threads.map((thread) => ({ ...thread, archivedAt: time(41) })))).rows,
  ).toEqual([]);
  expect(catchUp(away, facts([], true), clock(2))).toMatchObject({ partial: true, changes: [] });
});

it("requires evidence at return and now before calling a pull request ready", () => {
  const thread = finished("old", 1);
  const before = facts([{ ...thread, pullRequests: [link("failing", 1)] }]);
  const away = departure(before, clock(2));
  const passing = link("passing", 3);
  const updated = (pr: ThreadPullRequestLink) => facts([{ ...thread, pullRequests: [pr] }]);
  const ready = updated({
    ...passing,
    snapshot: { ...passing.snapshot!, reviewDecision: "approved", mergeability: "mergeable" },
  });
  const recap = catchUp(away, ready, clock(4))!;
  expect(recapRows(recap, ready).rows).toMatchObject([{ kind: "ready", actionable: true }]);
  expect(recapRows(recap, updated(passing)).rows).toMatchObject([
    { kind: "pullRequest", actionable: false },
  ]);
  expect(recapRows(catchUp(away, updated(passing), clock(4))!, ready).rows).toMatchObject([
    { kind: "pullRequest" },
  ]);
});

it("retains local completions through a remote backfill even after the thread starts a new run", () => {
  const away = departure(facts([]), clock(1));
  const original = catchUp(away, facts([finished("local", 2)], true), clock(4))!;
  const backfill = facts([finished("local", 5), finished("remote", 3)]);
  const combined = catchUp(away, backfill, clock(4), original)!;
  expect(combined.changes.map((change) => change.at)).toEqual([clock(3), clock(2)]);
  expect(catchUp(away, backfill, clock(4), combined)).toEqual(combined);
});

it("does not choose a winner between conflicting check results at the same sync time", () => {
  const away = departure(
    facts([
      {
        ...finished("a", 1),
        pullRequests: [link("passing", 1)],
      },
    ]),
    clock(2),
  );
  const a = { ...finished("a", 1), pullRequests: [link("failing", 3)] };
  const b = { ...finished("b", 1), pullRequests: [link("passing", 3)] };
  for (const after of [facts([a, b]), facts([b, a])]) {
    const recap = catchUp(away, after, clock(4))!;
    expect(recapRows(recap, after)).toMatchObject({
      partial: true,
      rows: [{ kind: "pullRequest", actionable: false }],
    });
  }
});
