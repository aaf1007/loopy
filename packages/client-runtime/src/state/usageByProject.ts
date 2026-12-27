import {
  AuthDiagnosticsReadScope,
  AuthOrchestrationReadScope,
  sessionGrantsScope,
  type EnvironmentId,
  type ScopedProjectRef,
  type SessionGrantInput,
  type UsageSummary,
} from "@t3tools/contracts";
import { scopedProjectKey } from "../environment/scoped.ts";
import { readProjectUsage, type ProjectUsageRow } from "./usage.ts";

interface UsageEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly session?: SessionGrantInput | undefined;
  readonly isConnected: boolean;
  readonly isPending: boolean;
  readonly error: string | null;
  readonly summary: UsageSummary | null;
}

function canReadProjectUsage(environment: UsageEnvironment): boolean {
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

export type ProjectUsageTotals = Readonly<ReturnType<typeof emptyTotals>>;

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

function readPermittedUsage(permitted: readonly UsageEnvironment[]) {
  return readProjectUsage(
    permitted.flatMap((environment) =>
      environment.summary && !environment.error
        ? [{ ...environment, summary: environment.summary, session: environment.session ?? null }]
        : [],
    ),
  );
}

function isAwaitingUsage(host: UsageEnvironment): boolean {
  return host.isPending || (!host.error && !host.summary);
}

function hasPartialCoverage({ environmentId, summary }: UsageEnvironment): boolean {
  return (
    summary !== null &&
    (summary.projectUsage?.environmentId !== environmentId ||
      summary.projectUsage.status !== "available" ||
      !summary.sources.some((source) => source.status !== "missing") ||
      summary.sources.some(
        (source) =>
          source.status === "partial" || source.status === "failed" || source.malformedRecords > 0,
      ))
  );
}

/** Splits all usage between projects. Projects plus `excluded` add up to the same usage unsplit. */
export function selectUsageByProject(environments: readonly UsageEnvironment[]) {
  const permitted = environments.filter(canReadProjectUsage);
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
        canReadProjectUsage(host) ? hasPartialCoverage(host) : !host.isPending,
      ),
  };
}
