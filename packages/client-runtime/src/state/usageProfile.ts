import {
  AuthDiagnosticsReadScope,
  AuthOrchestrationReadScope,
  isListedThreadLineage,
  sessionGrantsScope,
  type EnvironmentId,
  type ScopedProjectRef,
  type ScopedThreadRef,
  type SessionGrantInput,
  type UsageProviderKind,
  type UsageSummary,
  type UsageSummaryInput,
} from "@t3tools/contracts";
import { scopedProjectKey, scopedThreadKey, scopeThreadRef } from "../environment/scoped.ts";
import { threadPullRequestKeyOf, visibleThreadPullRequests } from "../threadPullRequests.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import { readProjectUsage, type ProjectUsageRow } from "./usage.ts";

interface ProfileEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly session?: SessionGrantInput | undefined;
  readonly isConnected: boolean;
  readonly isPending: boolean;
  readonly error: string | null;
  readonly summary: UsageSummary | null;
}

export function canReadUsageProfile(environment: ProfileEnvironment): boolean {
  const { session, isConnected } = environment;
  return (
    isConnected &&
    !!session &&
    sessionGrantsScope(session, AuthDiagnosticsReadScope) &&
    sessionGrantsScope(session, AuthOrchestrationReadScope)
  );
}

function emptyTotals() {
  return { totalTokens: 0, costUsd: 0, records: 0, unpricedRecords: 0 };
}

export type ProfileTotals = Readonly<ReturnType<typeof emptyTotals>>;

function addRow(target: ReturnType<typeof emptyTotals>, row: ProjectUsageRow): void {
  target.totalTokens += row.totalTokens;
  target.costUsd += row.costUsd;
  target.records += row.records;
  target.unpricedRecords += row.unpricedRecords;
}

function emptyExclusions() {
  return {
    unattributed: emptyTotals(),
    unsupported: emptyTotals(),
    unavailable: emptyTotals(),
    truncated: emptyTotals(),
  };
}

function readPermittedUsage(permitted: readonly ProfileEnvironment[]) {
  return readProjectUsage(
    permitted.flatMap((environment) =>
      environment.summary && !environment.error
        ? [{ ...environment, summary: environment.summary, session: environment.session ?? null }]
        : [],
    ),
  );
}

function isAwaitingUsage(host: ProfileEnvironment): boolean {
  return host.isPending || (!host.error && !host.summary);
}

function hasPartialCoverage(
  { environmentId, summary }: ProfileEnvironment,
  hiddenProviders?: ReadonlySet<UsageProviderKind>,
): boolean {
  return (
    summary !== null &&
    (summary.projectUsage?.environmentId !== environmentId ||
      summary.projectUsage.status !== "available" ||
      !summary.sources.some((source) => source.status !== "missing") ||
      summary.sources.some(
        (source) =>
          !hiddenProviders?.has(source.fingerprint.provider) &&
          (source.status === "partial" ||
            source.status === "failed" ||
            source.malformedRecords > 0),
      ))
  );
}

/** Splits all usage between projects. Projects plus `excluded` add up to the same usage unsplit. */
export function selectUsageByProject(environments: readonly ProfileEnvironment[]) {
  const permitted = environments.filter(canReadUsageProfile);
  const { rows, contractMismatches } = readPermittedUsage(permitted);
  const excluded = emptyExclusions();
  const projects = new Map<
    string,
    { readonly ref: ScopedProjectRef } & ReturnType<typeof emptyTotals>
  >();
  for (const row of rows) {
    if (row.attribution !== "attributed") {
      addRow(excluded[row.attribution], row);
      continue;
    }
    if (!row.project) continue;
    const key = scopedProjectKey(row.project);
    const project = projects.get(key) ?? { ref: row.project, ...emptyTotals() };
    addRow(project, row);
    projects.set(key, project);
  }
  return {
    projects: [...projects.values()],
    excluded,
    pending:
      permitted.some(isAwaitingUsage) ||
      environments.some((host) => host.isPending && !host.session),
    failed: permitted.some((host) => host.error !== null),
    incomplete:
      contractMismatches.length > 0 ||
      environments.some((host) =>
        canReadUsageProfile(host) ? hasPartialCoverage(host) : !host.isPending,
      ),
  };
}

export function selectProfileUsage({
  environments,
  projectRefs,
  hiddenProviders,
  modelKey,
}: {
  readonly environments: readonly ProfileEnvironment[];
  readonly projectRefs: readonly ScopedProjectRef[];
  readonly hiddenProviders: ReadonlySet<UsageProviderKind>;
  readonly modelKey: string | null;
}) {
  const permitted = environments.filter(canReadUsageProfile);
  const hosts = new Set(permitted.map(({ environmentId }) => environmentId));
  const members = projectRefs.filter((ref) => hosts.has(ref.environmentId));
  const projectKeys = new Set(members.map(scopedProjectKey));
  const memberHosts = new Set(members.map((ref) => ref.environmentId));
  const reporting = permitted.filter(({ environmentId }) => memberHosts.has(environmentId));
  // Choose owners across the whole selection before filtering by membership, just like All projects.
  const { rows, contractMismatches } = readPermittedUsage(permitted);
  const totals = emptyTotals();
  const excluded = emptyExclusions();
  const reported = emptyTotals();
  const estimated = emptyTotals();
  const byProject = new Map<string, ReturnType<typeof emptyTotals>>();
  const models = new Map<
    string,
    { key: string; provider: UsageProviderKind; model: string } & ReturnType<typeof emptyTotals>
  >();
  for (const row of rows) {
    if (!memberHosts.has(row.environmentId) || hiddenProviders.has(row.provider)) continue;
    const key = row.provider + ":" + row.model;
    if (modelKey !== null && key !== modelKey) continue;
    if (row.attribution !== "attributed") {
      addRow(excluded[row.attribution], row);
      continue;
    }
    if (!row.project) continue;
    const projectKey = scopedProjectKey(row.project);
    if (!projectKeys.has(projectKey)) continue;
    addRow(totals, row);
    if (row.costSource === "modelPriced") addRow(estimated, row);
    if (row.costSource === "providerReported") addRow(reported, row);
    const project = byProject.get(projectKey) ?? emptyTotals();
    addRow(project, row);
    byProject.set(projectKey, project);
    const model = models.get(key) ?? {
      key,
      model: row.model,
      provider: row.provider,
      ...emptyTotals(),
    };
    addRow(model, row);
    models.set(key, model);
  }

  return {
    projectKeys,
    totals,
    excluded,
    reported,
    estimated,
    byProject,
    models: [...models.values()],
    pending: reporting.some(isAwaitingUsage),
    failed: reporting.some((host) => host.error !== null),
    incomplete:
      members.length !== projectRefs.length ||
      contractMismatches.some(({ environmentId }) => memberHosts.has(environmentId)) ||
      reporting.some((host) => hasPartialCoverage(host, hiddenProviders)),
  };
}

function windowContains(window: UsageSummaryInput): (time: string | null | undefined) => boolean {
  const day = new Intl.DateTimeFormat("en-CA", {
    timeZone: window.timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const start = window.sinceTime && Date.parse(window.sinceTime);
  const end = window.untilTime && Date.parse(window.untilTime);
  return (time) => {
    if (!time) return false;
    const instant = Date.parse(time);
    if (!Number.isFinite(instant)) return false;
    if (typeof start === "number" && typeof end === "number")
      return instant >= start && instant < end;
    const date = day.format(instant);
    return date >= window.sinceDay && date <= window.untilDay;
  };
}

export interface ActivitySource {
  readonly ref: ScopedThreadRef;
  readonly title: string;
  readonly outcome: "run" | "child" | "completed" | "merged";
  readonly pullRequest?: string;
}

export function selectProfileActivity({
  threads,
  projectKeys,
  window,
}: {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly projectKeys: ReadonlySet<string>;
  readonly window: UsageSummaryInput;
}) {
  const contains = windowContains(window);
  const runs = new Set<string>();
  const tasks = new Set<string>();
  const merges = new Set<string>();
  const unresolved = new Set<string>();
  const sources: ActivitySource[] = [];
  let hasThreads = false;
  let childRuns = 0;
  let missingDates = false;
  for (const thread of threads) {
    if (thread.deletedAt || !projectKeys.has(scopedProjectKey(thread))) continue;
    hasThreads = true;
    const ref = scopeThreadRef(thread.environmentId, thread.id);
    const { title, latestRun, source } = thread;
    if (latestRun) {
      const key = JSON.stringify([thread.environmentId, latestRun.runId]);
      // Legacy shells substitute the thread's update time when no completion date was recorded.
      const completedAt = source.latestRunCompletedAt ? latestRun.completedAt : null;
      if (!completedAt && (!latestRun.startedAt || latestRun.status === "completed"))
        missingDates = true;
      if (!runs.has(key) && (contains(completedAt) || contains(latestRun.startedAt))) {
        runs.add(key);
        const child =
          !isListedThreadLineage(thread.lineage) || !!thread.delegatedFrom || !!thread.workflowRun;
        if (child) childRuns++;
        const completed =
          !child &&
          !source.latestRunBackgroundWake &&
          source.status === "completed" &&
          contains(completedAt);
        if (completed) tasks.add(scopedThreadKey(ref));
        sources.push({ ref, title, outcome: child ? "child" : completed ? "completed" : "run" });
      }
    }
    for (const link of visibleThreadPullRequests(thread.pullRequests)) {
      const snapshot = link.snapshot;
      const key = threadPullRequestKeyOf(link);
      if (
        !snapshot ||
        (snapshot.state === "merged" && !Number.isFinite(Date.parse(snapshot.mergedAt ?? "")))
      ) {
        unresolved.add(key);
        continue;
      }
      if (snapshot.state !== "merged" || !contains(snapshot.mergedAt) || merges.has(key)) continue;
      merges.add(key);
      sources.push({ ref, title, outcome: "merged", pullRequest: key });
    }
  }
  return {
    hasThreads,
    runs: runs.size,
    childRuns,
    completedTasks: tasks.size,
    mergedPullRequests: merges.size,
    missingDates,
    unresolved: [...unresolved].some((key) => !merges.has(key)),
    sources,
  };
}
