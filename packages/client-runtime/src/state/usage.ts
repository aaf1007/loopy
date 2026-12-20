import {
  AuthDiagnosticsReadScope,
  AuthOrchestrationReadScope,
  USAGE_CONTRACT_VERSION,
  sessionGrantsScope,
  type EnvironmentId,
  type ScopedProjectRef,
  type SessionGrantInput,
  type UsageBucket,
  type UsageModelFilter,
  type UsageSummaryInput,
} from "@t3tools/contracts";
import {
  bucketTokens,
  selectUsageContributions,
  type EnvironmentUsage,
} from "@t3tools/shared/usageMerge";
import * as Schema from "effect/Schema";
import type { AtomRegistry } from "effect/reactivity";

import { EnvironmentRpcUnavailableError } from "../rpc/client.ts";
import type { createEnvironmentPresentationAtoms } from "./presentation.ts";
import { executeAtomQuery, runAtomCommand, squashAtomCommandFailure } from "./runtime.ts";
import type { createServerEnvironmentAtoms } from "./server.ts";

const isEnvironmentRpcUnavailable = Schema.is(EnvironmentRpcUnavailableError);

/** The Usage tab asks each environment with that environment's configured model filter. */
export function usageSummaryInput(
  input: UsageSummaryInput,
  modelFilter: UsageModelFilter | undefined,
): UsageSummaryInput {
  return modelFilter === undefined ? input : { ...input, modelFilter };
}

/** Use one cached query per environment/window, independent of the selected projects. */
export function projectUsageSummaryInput({
  input,
  modelFilter,
  session,
}: {
  input: UsageSummaryInput;
  modelFilter?: UsageModelFilter | undefined;
  session: SessionGrantInput | null;
}): UsageSummaryInput | null {
  if (!session || !sessionGrantsScope(session, AuthDiagnosticsReadScope)) return null;
  return usageSummaryInput(
    {
      ...input,
      includeProjectUsage: sessionGrantsScope(session, AuthOrchestrationReadScope),
    },
    modelFilter,
  );
}

export interface ProjectUsageRow extends Pick<
  UsageBucket,
  | "day"
  | "hourStart"
  | "provider"
  | "model"
  | "totals"
  | "costUsd"
  | "cacheSavingsUsd"
  | "costSource"
  | "records"
  | "unpricedRecords"
  | "unpricedTokens"
> {
  readonly environmentId: EnvironmentId;
  readonly project: ScopedProjectRef | null;
  readonly attribution: "attributed" | "unattributed" | "unsupported" | "unavailable" | "truncated";
  readonly totalTokens: number;
}

/** Recheck current grants before reading a previously cached answer. */
export function readProjectUsage(
  environments: readonly (EnvironmentUsage & { readonly session: SessionGrantInput | null })[],
) {
  const authorized = environments.filter(
    ({ session }) => session !== null && sessionGrantsScope(session, AuthDiagnosticsReadScope),
  );
  const { contributions, contractMismatches } = selectUsageContributions(
    authorized,
    USAGE_CONTRACT_VERSION,
  );
  const rows: ProjectUsageRow[] = [];
  for (const { environment, buckets } of contributions) {
    const { environmentId, summary, session } = environment;
    const detail =
      session &&
      sessionGrantsScope(session, AuthOrchestrationReadScope) &&
      summary.projectUsage?.environmentId === environmentId
        ? summary.projectUsage
        : undefined;
    for (const bucket of buckets) {
      const { day, hourStart, provider, model } = bucket;
      const cell = { environmentId, day, hourStart, provider, model };
      const unsupported = detail?.unsupportedProviders.includes(provider);
      if (
        !detail ||
        detail.status === "unavailable" ||
        unsupported ||
        !bucket.projectShares?.length
      ) {
        rows.push({
          ...cell,
          project: null,
          attribution: unsupported
            ? "unsupported"
            : detail?.status === "truncated"
              ? "truncated"
              : "unavailable",
          totals: bucket.totals,
          totalTokens: bucketTokens(bucket),
          costUsd: bucket.costUsd,
          cacheSavingsUsd: bucket.cacheSavingsUsd,
          costSource: bucket.costSource,
          records: bucket.records,
          unpricedRecords: bucket.unpricedRecords,
          unpricedTokens: bucket.unpricedTokens,
        });
        continue;
      }
      for (const { projectId, ...share } of bucket.projectShares) {
        const totalTokens = bucketTokens(share);
        rows.push({
          ...cell,
          ...share,
          project: projectId === null ? null : { environmentId, projectId },
          attribution: projectId === null ? "unattributed" : "attributed",
          totalTokens,
          unpricedRecords: share.costSource === "unpriced" ? share.records : 0,
          unpricedTokens: share.costSource === "unpriced" ? totalTokens : 0,
        });
      }
    }
  }
  return { rows, contractMismatches };
}

const limitsRefreshAfter = new Map<EnvironmentId, number>();
const limitsRefreshes = new Map<EnvironmentId, Promise<unknown>>();

export async function refreshUsageLimits<A>(
  environmentId: EnvironmentId,
  refresh: () => Promise<A>,
  automatic = false,
): Promise<A | undefined> {
  const pending = limitsRefreshes.get(environmentId);
  if (pending !== undefined) {
    return automatic ? undefined : ((await pending) as A);
  }
  const refreshAfter = limitsRefreshAfter.get(environmentId) ?? 0;
  // @effect-diagnostics-next-line globalDate:off
  if (automatic && Date.now() < refreshAfter) return;
  const current = Promise.resolve()
    .then(refresh)
    .finally(() => {
      limitsRefreshes.delete(environmentId);
      // @effect-diagnostics-next-line globalDate:off
      limitsRefreshAfter.set(environmentId, Date.now() + 5 * 60_000);
    });
  limitsRefreshes.set(environmentId, current);
  return await current;
}

export async function refreshUsage({
  registry,
  server,
  presentations,
  environmentIds,
  input,
}: {
  registry: AtomRegistry.AtomRegistry;
  server: Pick<
    ReturnType<typeof createServerEnvironmentAtoms>,
    "usageSummary" | "refreshUsageRates" | "usageModelFilterAtom"
  >;
  presentations: Pick<ReturnType<typeof createEnvironmentPresentationAtoms>, "presentationAtom">;
  environmentIds: readonly EnvironmentId[];
  input: UsageSummaryInput;
}): Promise<void> {
  await Promise.all(
    environmentIds.map(async (environmentId) => {
      const query = server.usageSummary({
        environmentId,
        input: usageSummaryInput(input, registry.get(server.usageModelFilterAtom(environmentId))),
      });
      const presentation = presentations.presentationAtom(environmentId);
      const controller = new AbortController();
      const abortWhenDisconnected = () => {
        if (registry.get(presentation)?.connection.phase !== "connected") controller.abort();
      };
      const unsubscribe = registry.subscribe(presentation, abortWhenDisconnected);
      abortWhenDisconnected();
      try {
        const ratesResult = await runAtomCommand(
          registry,
          server.refreshUsageRates,
          { environmentId, input: {} },
          { reportFailure: false },
        );
        const sessionUnavailable =
          ratesResult._tag === "Failure" &&
          isEnvironmentRpcUnavailable(squashAtomCommandFailure(ratesResult));
        registry.refresh(query);
        if (sessionUnavailable || controller.signal.aborted) return;
        await executeAtomQuery(registry, query, {
          reportFailure: false,
          signal: controller.signal,
        });
      } finally {
        unsubscribe();
      }
    }),
  );
}
