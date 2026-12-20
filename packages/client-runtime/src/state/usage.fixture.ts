import {
  AuthDiagnosticsReadScope,
  AuthOrchestrationReadScope,
  EnvironmentId,
  ProjectId,
  UsageDay,
  USAGE_CONTRACT_VERSION,
  type UsageSource,
  type UsageSummary,
} from "@t3tools/contracts";

const day = UsageDay.make("2026-08-01");
const totals = {
  uncachedInputTokens: 12,
  cachedInputTokens: 6,
  cacheCreationTokens: 2,
  outputTokens: 5,
  reasoningTokens: 3,
};
const projectId = ProjectId.make("same-local-id");
const known = {
  projectId,
  totals,
  costSource: "modelPriced" as const,
  costUsd: 1,
  cacheSavingsUsd: 0.1,
  records: 1,
};
const unknown = {
  projectId: null,
  totals: {
    uncachedInputTokens: 5,
    cachedInputTokens: 0,
    cacheCreationTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
  },
  costSource: "unpriced" as const,
  costUsd: 0,
  cacheSavingsUsd: 0,
  records: 1,
};

function source(provider: "codex" | "cursor", hostId: string): UsageSource {
  return {
    fingerprint: {
      provider,
      hostId,
      resolvedHomePath: provider === "cursor" ? "cursor-account:shared" : "/sessions",
      volumeId: hostId,
    },
    status: "ok",
    scannedFiles: 1,
    skippedFiles: 0,
    malformedRecords: 0,
    distinctSessions: 1,
    message: null,
  };
}

export function projectUsageFixture(host: string) {
  const summary: UsageSummary = {
    contractVersion: USAGE_CONTRACT_VERSION,
    readAt: "2026-08-02T00:00:00Z",
    sinceDay: day,
    untilDay: day,
    timeZone: "UTC",
    scanDurationMs: 1,
    pricing: { status: "fresh", source: "fixture", fetchedAt: null, knownModels: 1 },
    projectUsage: {
      environmentId: EnvironmentId.make(host),
      status: "available",
      unsupportedProviders: ["cursor", "antigravity"],
    },
    sources: [source("codex", host), source("cursor", "cursor.com")],
    buckets: [
      {
        day,
        provider: "codex",
        model: "orbit",
        totals: { ...totals, uncachedInputTokens: 17 },
        costSource: "modelPriced",
        costUsd: 1,
        cacheSavingsUsd: 0.1,
        records: 2,
        sessions: 1,
        unpricedRecords: 1,
        unpricedTokens: 5,
        projectShares: [known, unknown],
      },
      {
        day,
        provider: "cursor",
        model: "drift",
        totals: { ...unknown.totals, uncachedInputTokens: 10 },
        costSource: "providerReported",
        costUsd: 0.5,
        cacheSavingsUsd: 0,
        records: 1,
        sessions: 0,
        unpricedRecords: 0,
        unpricedTokens: 0,
      },
    ],
  };
  return {
    label: host,
    environmentId: EnvironmentId.make(host),
    summary,
    session: {
      authenticated: true,
      permissions: [AuthDiagnosticsReadScope, AuthOrchestrationReadScope],
    },
  };
}

// Two hosts each own 25 tokens and have 5 unassigned. Both report the same 10-token account.
export const expectedProjectUsage = {
  totalTokens: 70,
  costUsd: 2.5,
  records: 5,
  unpricedTokens: 10,
};
