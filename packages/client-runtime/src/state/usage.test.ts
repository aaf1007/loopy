import {
  AuthDiagnosticsReadScope,
  AuthOrchestrationReadScope,
  EnvironmentId,
  USAGE_MERGE_COMPATIBLE_SINCE,
  UsageDay,
  USAGE_CONTRACT_VERSION,
  type UsageModelFilter,
  UsageSummary,
  type UsageSummaryInput,
} from "@t3tools/contracts";
import { mergeUsage } from "@t3tools/shared/usageMerge";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { EnvironmentPresentation } from "../connection/presentation.ts";
import { expectedProjectUsage, projectUsageFixture } from "./usage.fixture.ts";
import {
  projectUsageSummaryInput,
  readProjectUsage,
  refreshUsage,
  refreshUsageLimits,
} from "./usage.ts";

const input = {
  sinceDay: UsageDay.make("2026-09-05"),
  untilDay: UsageDay.make("2026-09-05"),
  timeZone: "UTC",
};
const pricing = { status: "fresh" as const, source: "test", fetchedAt: null, knownModels: 1 };
const summary: UsageSummary = {
  ...input,
  contractVersion: USAGE_CONTRACT_VERSION,
  readAt: "2026-09-05T12:00:00Z",
  buckets: [],
  sources: [],
  pricing,
  scanDurationMs: 1,
};

const decodeSummary = Schema.decodeSync(UsageSummary);

describe("project usage", () => {
  it("uses the same owners as Usage before qualifying local IDs, including a shared account and repeated mount", () => {
    const local = projectUsageFixture("a");
    const remote = projectUsageFixture("b");
    const mirror = { ...local, environmentId: EnvironmentId.make("mirror") };
    const answers = [local, remote, mirror];
    const { rows } = readProjectUsage(answers);
    expect(
      rows.filter((row) => row.project).map(({ project, totalTokens }) => [project, totalTokens]),
    ).toEqual([
      [{ environmentId: "a", projectId: "same-local-id" }, 25],
      [{ environmentId: "b", projectId: "same-local-id" }, 25],
    ]);
    expect(
      rows.filter((row) => row.attribution === "unsupported").map((row) => row.totalTokens),
    ).toEqual([10]);
    expect(
      rows.filter((row) => row.attribution === "unattributed").map((row) => row.totalTokens),
    ).toEqual([5, 5]);
    const totals = {
      totalTokens: rows.reduce((n, row) => n + row.totalTokens, 0),
      costUsd: rows.reduce((n, row) => n + row.costUsd, 0),
      records: rows.reduce((n, row) => n + row.records, 0),
      unpricedTokens: rows.reduce((n, row) => n + (row.unpricedTokens ?? 0), 0),
    };
    expect(totals).toEqual(expectedProjectUsage);
    const ordinary = mergeUsage(answers, USAGE_CONTRACT_VERSION);
    expect(ordinary).toMatchObject({
      totalTokens: totals.totalTokens,
      costUsd: totals.costUsd,
      records: totals.records,
    });
    expect(ordinary.models.reduce((n, model) => n + model.unpricedTokens, 0)).toBe(
      totals.unpricedTokens,
    );
  });

  it("does not expose cached project identities after either permission is withdrawn", () => {
    const answer = projectUsageFixture("a");
    const modelFilter = { exclude: [{ model: "hidden" }] };
    expect(projectUsageSummaryInput({ input, modelFilter, session: answer.session })).toEqual({
      ...input,
      includeProjectUsage: true,
      modelFilter,
    });
    const diagnostics = { authenticated: true, permissions: [AuthDiagnosticsReadScope] };
    expect(projectUsageSummaryInput({ input, session: diagnostics })?.includeProjectUsage).toBe(
      false,
    );
    const restricted = readProjectUsage([{ ...answer, session: diagnostics }]);
    expect(restricted.rows.map((row) => [row.attribution, row.totalTokens])).toEqual([
      ["unavailable", 30],
      ["unavailable", 10],
    ]);
    expect(JSON.stringify(restricted)).not.toContain("same-local-id");
    const stale = readProjectUsage([{ ...answer, environmentId: EnvironmentId.make("other") }]);
    expect(stale.rows.every((row) => row.project === null)).toBe(true);
    for (const session of [
      null,
      { authenticated: true, permissions: [AuthOrchestrationReadScope] },
    ]) {
      expect(projectUsageSummaryInput({ input, session })).toBeNull();
      expect(readProjectUsage([{ ...answer, session }]).rows).toEqual([]);
    }
  });

  it("keeps compatible legacy totals, skips incompatible hosts and falls back to a whole truncated bucket", () => {
    const answer = projectUsageFixture("a");
    const { projectUsage: _, ...plain } = answer.summary;
    const legacy = decodeSummary({
      ...plain,
      contractVersion: USAGE_MERGE_COMPATIBLE_SINCE,
      buckets: plain.buckets.map(({ projectShares: _, ...bucket }) => bucket),
    });
    const old = readProjectUsage([{ ...answer, summary: legacy }]);
    expect(old.rows.map((row) => [row.attribution, row.totalTokens])).toEqual([
      ["unavailable", 30],
      ["unavailable", 10],
    ]);
    const incompatible = readProjectUsage([
      { ...answer, summary: { ...legacy, contractVersion: USAGE_MERGE_COMPATIBLE_SINCE - 1 } },
    ]);
    expect(incompatible.rows).toEqual([]);
    expect(incompatible.contractMismatches[0]?.direction).toBe("serverBehind");
    const limited = readProjectUsage([
      {
        ...answer,
        summary: {
          ...legacy,
          projectUsage: {
            environmentId: answer.environmentId,
            status: "truncated",
            unsupportedProviders: ["cursor"],
          },
        },
      },
    ]);
    expect(limited.rows[0]).toMatchObject({
      attribution: "truncated",
      project: null,
      totalTokens: 30,
      unpricedTokens: 5,
    });
  });
});

const registries: AtomRegistry.AtomRegistry[] = [];
afterEach(() => {
  for (const registry of registries.splice(0)) registry.dispose();
});

function harness(ids = ["a"], modelFilters: Record<string, UsageModelFilter> = {}) {
  const registry = AtomRegistry.make();
  registries.push(registry);
  const environments = ids.map((id) => {
    const environmentId = EnvironmentId.make(id);
    const rates = Promise.withResolvers<
      AsyncResult.Success<typeof pricing> | AsyncResult.Failure<never, Error>
    >();
    const scan = Promise.withResolvers<UsageSummary>();
    const scanStarted = Promise.withResolvers<void>();
    const presentation = Atom.make({
      connection: { phase: "connected" },
    } as EnvironmentPresentation | null);
    const query = Atom.make(
      Effect.promise(() => {
        scanStarted.resolve();
        return scan.promise;
      }),
    );
    return { environmentId, rates, scan, scanStarted, presentation, query };
  });
  function get(environmentId: EnvironmentId) {
    const environment = environments.find((entry) => entry.environmentId === environmentId);
    if (!environment) throw new Error(`Unknown environment: ${environmentId}`);
    return environment;
  }
  const requested: { environmentId: EnvironmentId; input: UsageSummaryInput }[] = [];
  const options = {
    registry,
    environmentIds: environments.map((entry) => entry.environmentId),
    input,
    server: {
      usageSummary: (target: { environmentId: EnvironmentId; input: UsageSummaryInput }) => {
        requested.push(target);
        return get(target.environmentId).query;
      },
      usageModelFilterAtom: (environmentId: EnvironmentId) =>
        Atom.make<UsageModelFilter | undefined>(modelFilters[environmentId]),
      refreshUsageRates: {
        label: "test:rates",
        requiredScopes: () => [],
        permissionAtom: () => Atom.make(true),
        run: (
          _registry: AtomRegistry.AtomRegistry,
          { environmentId }: { environmentId: EnvironmentId },
        ) =>
          Effect.promise(() => get(environmentId).rates.promise).pipe(
            Effect.flatMap((result) =>
              AsyncResult.isSuccess(result)
                ? Effect.succeed(result.value)
                : Effect.failCause(result.cause),
            ),
          ),
      },
    },
    presentations: {
      presentationAtom: (environmentId: EnvironmentId) => get(environmentId).presentation,
    },
  } satisfies Parameters<typeof refreshUsage>[0];
  return { registry, environments, requested, refresh: () => refreshUsage(options) };
}

describe("manual usage refresh", () => {
  it.each(["success", "failure"])("waits for the rescan after a pricing %s", async (result) => {
    const {
      environments: [environment],
      refresh,
    } = harness();
    const entry = environment!;
    let finished = false;
    const refreshing = refresh().then(() => {
      finished = true;
    });
    expect(finished).toBe(false);
    entry.rates.resolve(
      result === "success"
        ? AsyncResult.success(pricing)
        : AsyncResult.fail(new Error("Pricing offline")),
    );
    await entry.scanStarted.promise;
    expect(finished).toBe(false);
    entry.scan.resolve(summary);
    await refreshing;
    expect(finished).toBe(true);
  });

  it("rescans each environment with its own configured model filter", async () => {
    const modelFilter = { include: [{ provider: "claude" as const, model: "orbit-1" }] };
    const { environments, requested, refresh } = harness(["filtered", "plain"], {
      filtered: modelFilter,
    });
    const refreshing = refresh();
    for (const entry of environments) {
      entry.rates.resolve(AsyncResult.success(pricing));
      entry.scan.resolve(summary);
    }
    await refreshing;
    expect(requested).toEqual([
      { environmentId: "filtered", input: { ...input, modelFilter } },
      { environmentId: "plain", input },
    ]);
  });

  it("settles when an environment disconnects during the rescan", async () => {
    const {
      registry,
      environments: [environment],
      refresh,
    } = harness();
    const entry = environment!;
    const refreshing = refresh();
    entry.rates.resolve(AsyncResult.success(pricing));
    await entry.scanStarted.promise;
    registry.set(entry.presentation, null);
    await refreshing;
  });

  it("waits for healthy environments without waiting for a recovering environment", async () => {
    const { registry, environments, refresh } = harness(["healthy", "recovering"]);
    const [healthy, recovering] = environments;
    registry.set(recovering!.presentation, null);
    let finished = false;
    const refreshing = refresh().then(() => {
      finished = true;
    });
    for (const entry of environments) entry.rates.resolve(AsyncResult.success(pricing));
    await healthy!.scanStarted.promise;
    expect(finished).toBe(false);
    healthy!.scan.resolve(summary);
    await refreshing;
    expect(finished).toBe(true);
  });

  it("replaces a scan that started before pricing was refreshed", async () => {
    const {
      registry,
      environments: [environment],
      refresh,
    } = harness();
    const entry = environment!;
    let reads = 0;
    const rescanned = Promise.withResolvers<void>();
    const query = Atom.make(
      Effect.promise(() => {
        reads += 1;
        if (reads > 1) {
          rescanned.resolve();
          return Promise.resolve(summary);
        }
        return new Promise<UsageSummary>(() => {});
      }),
    );
    entry.query = query;
    const unmount = registry.mount(query);
    expect(reads).toBe(1);
    const refreshing = refresh();
    entry.rates.resolve(AsyncResult.success(pricing));
    await rescanned.promise;
    await refreshing;
    expect(reads).toBe(2);
    unmount();
  });
});

describe("limits refresh cooldown", () => {
  it("shares an in-flight check and skips duplicate automatic refreshes", async () => {
    const id = EnvironmentId.make("limits-in-flight");
    const oldCheck = Promise.withResolvers<string>();
    const first = refreshUsageLimits(id, () => oldCheck.promise, true);
    const newCheck = vi.fn(async () => "new limits");
    const manual = refreshUsageLimits(id, newCheck);
    expect(await refreshUsageLimits(id, newCheck, true)).toBeUndefined();
    expect(newCheck).not.toHaveBeenCalled();
    oldCheck.resolve("old limits");
    expect(await first).toBe("old limits");
    expect(await manual).toBe("old limits");
    expect(newCheck).not.toHaveBeenCalled();
  });
});
