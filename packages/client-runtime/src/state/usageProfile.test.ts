import {
  AuthDiagnosticsReadScope,
  EnvironmentId,
  ProjectId,
  RunId,
  ThreadId,
  USAGE_CONTRACT_VERSION,
  USAGE_MERGE_COMPATIBLE_SINCE,
  type OrchestrationV2ThreadShell,
  type ThreadPullRequestLink,
} from "@t3tools/contracts";
import { mergeUsage } from "@t3tools/shared/usageMerge";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import { scopedProjectKey, scopeProjectRef } from "../environment/scoped.ts";
import { presentThreadShell } from "./models.ts";
import { v2ThreadShell } from "./orchestrationV2TestFixtures.ts";
import { buildProjectGroups } from "./projectGrouping.ts";
import { projectProfileFixtures } from "./projectProfileFixtures.ts";
import { createProjectScopeResolver } from "./projectProfiles.ts";
import { expectedProjectUsage, projectUsageFixture } from "./usage.fixture.ts";
import { selectProfileActivity, selectProfileUsage, selectUsageByProject } from "./usageProfile.ts";

const { local, remote, app, website, personal, settings, home, work } = projectProfileFixtures();
const id = ProjectId.make("same-local-id");
const projects = [{ ...app, id }, { ...website, id }, personal];
const resolve = createProjectScopeResolver({
  projects,
  groups: buildProjectGroups({ projects, settings }),
  connectedEnvironmentIds: [local, remote],
});
function answer(host: string) {
  return { ...projectUsageFixture(host), isPending: false, isConnected: true, error: null };
}
const a = answer(local);
const b = answer(remote);
const base = {
  projectRefs: resolve({ kind: "profile", profile: work }).projectRefs,
  hiddenProviders: new Set<never>(),
  modelKey: null,
};
const window = { sinceDay: a.summary.sinceDay, untilDay: a.summary.untilDay, timeZone: "UTC" };

describe("profile usage", () => {
  it("reconciles two overlapping profiles, repeated members, shared accounts and a duplicate mount", () => {
    const environments = [a, b, { ...a, environmentId: EnvironmentId.make("z-mirror") }];
    const both = selectProfileUsage({
      ...base,
      environments,
      projectRefs: base.projectRefs.concat(base.projectRefs),
    });
    const one = selectProfileUsage({
      ...base,
      environments,
      projectRefs: resolve({ kind: "profile", profile: home }).projectRefs,
    });
    expect(both.totals).toEqual({ totalTokens: 50, costUsd: 2, records: 2, unpricedRecords: 0 });
    expect(both.models).toMatchObject([{ model: "orbit", totalTokens: 50 }]);
    expect(both.byProject.size).toBe(2);
    expect(one.totals).toMatchObject({ totalTokens: 25, costUsd: 1 });
    expect([...one.byProject.keys()]).toEqual([scopedProjectKey(scopeProjectRef(remote, id))]);
    expect(both.excluded.unattributed).toMatchObject({ totalTokens: 10, unpricedRecords: 2 });
    expect(both.excluded.unsupported).toMatchObject({ totalTokens: 10, costUsd: 0.5 });
    const parts = [both.totals, ...Object.values(both.excluded)];
    for (const field of ["totalTokens", "records", "costUsd"] as const) {
      expect(parts.reduce((sum, part) => sum + part[field], 0)).toBe(expectedProjectUsage[field]);
    }
    expect(selectProfileUsage({ ...base, environments, projectRefs: [] }).models).toEqual([]);
  });

  it.each([
    { isConnected: false },
    { session: { authenticated: true, permissions: [AuthDiagnosticsReadScope] } },
    { session: undefined },
  ])("drops cached projects, conversations and totals for inaccessible hosts %o", (change) => {
    const result = selectProfileUsage({ ...base, environments: [{ ...a, ...change }, b] });
    expect(result.incomplete).toBe(true);
    expect(result.totals.totalTokens).toBe(25);
    expect(result.projectKeys.has(scopedProjectKey(scopeProjectRef(local, id)))).toBe(false);
    expect(
      selectProfileActivity({
        threads: [thread("private")],
        projectKeys: result.projectKeys,
        window,
      }).sources,
    ).toEqual([]);
  });

  it("keeps unknown legacy, incompatible and truncated coverage apart from unassigned data", () => {
    const { projectUsage: _, ...plain } = a.summary;
    const old = { ...a, summary: { ...plain, contractVersion: USAGE_MERGE_COMPATIBLE_SINCE } };
    const legacy = selectProfileUsage({ ...base, environments: [old, b] });
    expect(legacy.incomplete).toBe(true);
    expect(legacy.totals.totalTokens).toBe(25);
    expect(legacy.excluded.unavailable.totalTokens).toBe(40);
    expect(legacy.excluded.unattributed.totalTokens).toBe(5);
    const incompatible = selectProfileUsage({
      ...base,
      environments: [{ ...old, summary: { ...plain, contractVersion: 0 } }],
    });
    expect(incompatible.incomplete).toBe(true);
    expect(incompatible.models).toEqual([]);
    const limited = selectProfileUsage({
      ...base,
      environments: [
        {
          ...a,
          summary: {
            ...plain,
            projectUsage: {
              environmentId: local,
              status: "truncated",
              unsupportedProviders: ["cursor"],
            },
            buckets: plain.buckets.map(({ projectShares: _, ...bucket }) => bucket),
          },
        },
      ],
    });
    expect(limited.excluded.truncated.totalTokens).toBe(30);
    expect(limited.excluded.unsupported.totalTokens).toBe(10);
  });

  it("filters models and providers while retaining price provenance, including known zero", () => {
    const bucket = a.summary.buckets[0]!;
    const share = bucket.projectShares![0]!;
    const environments = [
      {
        ...a,
        summary: {
          ...a.summary,
          buckets: [
            bucket,
            {
              ...bucket,
              model: "free",
              projectShares: [{ ...share, costSource: "providerReported" as const, costUsd: 0 }],
            },
            {
              ...bucket,
              model: "unknown",
              projectShares: [{ ...share, costSource: "unpriced" as const, costUsd: 0 }],
            },
          ],
        },
      },
    ];
    const report = selectProfileUsage({ ...base, environments });
    expect(report.totals).toMatchObject({ costUsd: 1, records: 3, unpricedRecords: 1 });
    expect(report.reported).toMatchObject({ records: 1, costUsd: 0 });
    expect(report.estimated).toMatchObject({ records: 1, costUsd: 1 });
    expect(selectProfileUsage({ ...base, environments, modelKey: "codex:free" }).totals).toEqual({
      costUsd: 0,
      records: 1,
      unpricedRecords: 0,
      totalTokens: 25,
    });
    expect(
      selectProfileUsage({ ...base, environments, modelKey: "codex:unknown" }).totals
        .unpricedRecords,
    ).toBe(1);
    expect(
      selectProfileUsage({ ...base, environments, hiddenProviders: new Set(["codex"]) }).models,
    ).toEqual([]);
  });
});

describe("usage by project", () => {
  const sum = (
    { projects, excluded }: ReturnType<typeof selectUsageByProject>,
    field: "totalTokens" | "records" | "costUsd",
  ) => [...projects, ...Object.values(excluded)].reduce((total, part) => total + part[field], 0);

  it("gives each project the figures its profile shows and adds up to the headline total", () => {
    const environments = [a, b, { ...a, environmentId: EnvironmentId.make("z-mirror") }];
    const usage = selectUsageByProject(environments);
    const profile = selectProfileUsage({ ...base, environments });
    const headline = mergeUsage(environments, USAGE_CONTRACT_VERSION);

    expect(
      new Map(usage.projects.map(({ ref, ...totals }) => [scopedProjectKey(ref), totals])),
    ).toEqual(profile.byProject);
    expect(usage.excluded).toEqual(profile.excluded);
    for (const field of ["totalTokens", "records", "costUsd"] as const) {
      expect(sum(usage, field)).toBe(expectedProjectUsage[field]);
      expect(sum(usage, field)).toBe(headline[field]);
    }
    expect(selectUsageByProject([a, b])).toMatchObject({
      incomplete: false,
      failed: false,
      pending: false,
    });
  });

  it("counts a server without project detail as unavailable and says coverage is incomplete", () => {
    const { projectUsage: _, ...plain } = a.summary;
    const usage = selectUsageByProject([{ ...a, summary: plain }, b]);
    expect(usage.projects.map(({ ref }) => ref.environmentId)).toEqual([remote]);
    expect(usage.excluded.unavailable.totalTokens).toBe(40);
    expect(usage.incomplete).toBe(true);
  });

  it.each([
    ["offline", { isConnected: false }],
    ["denied", { session: { authenticated: true, permissions: [AuthDiagnosticsReadScope] } }],
  ])("leaves an %s environment's projects out and says so", (_name, change) => {
    const usage = selectUsageByProject([{ ...a, ...change }, b]);
    expect(usage.projects.map(({ ref }) => ref.environmentId)).toEqual([remote]);
    expect(usage.incomplete).toBe(true);
  });

  it("waits for environments that have not answered and reports the ones that failed", () => {
    const waiting = { ...a, summary: null, session: undefined, isPending: true };
    expect(selectUsageByProject([waiting, b])).toMatchObject({ pending: true, incomplete: false });
    expect(selectUsageByProject([{ ...a, summary: null, error: "failure" }, b])).toMatchObject({
      pending: false,
      failed: true,
    });
  });
});

const when = "2026-08-01T01:30:00.000Z";
const completed = DateTime.makeUnsafe(when);
function thread(name: string, changes: Partial<OrchestrationV2ThreadShell> = {}) {
  return presentThreadShell(local, {
    ...v2ThreadShell,
    id: ThreadId.make(name),
    projectId: id,
    title: name,
    latestRunId: RunId.make(name),
    latestRunCompletedAt: completed,
    status: "completed",
    ...changes,
  });
}
const pr: ThreadPullRequestLink = {
  host: "github.com",
  repository: "Example/App",
  number: 7,
  url: "https://github.com/Example/App/pull/7",
  linkedAt: when,
  source: "manual",
  stack: null,
  snapshot: {
    state: "merged",
    mergedAt: when,
    title: "Change",
    headBranch: "fix",
    baseBranch: "main",
    isDraft: false,
    syncedAt: when,
    updatedAt: when,
  },
};
const projectKeys = new Set([scopedProjectKey(scopeProjectRef(local, id))]);
describe("profile activity", () => {
  it("deduplicates runs and merges and never promotes children, cancellations or closed links", () => {
    const parent = thread("parent", { pullRequests: [pr, { ...pr, number: 9, snapshot: null }] });
    const child = thread("child", {
      lineage: {
        parentThreadId: parent.id,
        rootThreadId: parent.id,
        relationshipToParent: "subagent",
      },
      pullRequests: [
        { ...pr, repository: "example/app" },
        { ...pr, number: 10, snapshot: { ...pr.snapshot!, state: "closed" } },
        { ...pr, number: 11, source: "stack-dismissed" },
      ],
    });
    const result = selectProfileActivity({
      threads: [
        parent,
        child,
        child,
        parent,
        thread("cancelled", { status: "cancelled" }),
        thread("private", { projectId: personal.id }),
        thread("deleted", { deletedAt: completed }),
        thread("wake", { latestRunBackgroundWake: true }),
        thread("legacy", { latestRunCompletedAt: undefined, updatedAt: completed }),
      ],
      projectKeys,
      window,
    });
    expect(result).toMatchObject({
      runs: 4,
      childRuns: 1,
      completedTasks: 1,
      mergedPullRequests: 1,
      unresolved: true,
      missingDates: true,
    });
    expect(result.sources.map(({ title }) => title)).toEqual([
      "parent",
      "parent",
      "child",
      "cancelled",
      "wake",
    ]);
  });
  it("uses the viewer's calendar, exclusive hourly end and independent merge dates", () => {
    const threads = [
      thread("first", {
        pullRequests: [pr],
        latestRunCompletedAt: DateTime.makeUnsafe("2026-08-01T03:00:00Z"),
      }),
    ];
    expect(
      selectProfileActivity({
        threads,
        projectKeys,
        window: { ...window, timeZone: "America/Vancouver" },
      }),
    ).toMatchObject({ runs: 0, mergedPullRequests: 0 });
    expect(
      selectProfileActivity({
        threads,
        projectKeys,
        window: { ...window, sinceTime: when, untilTime: "2026-08-01T03:00:00Z" },
      }),
    ).toMatchObject({ runs: 0, mergedPullRequests: 1 });
  });
});
