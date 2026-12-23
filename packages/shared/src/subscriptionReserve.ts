import type {
  DelegatedTaskReserve,
  DelegatedTaskReserveCheck,
  ProviderInstanceId,
  ServerProvider,
  ServerProviderUsageWindow,
} from "@t3tools/contracts";

import {
  antigravityWindowLimitsModel,
  claudeWindowLimitsModel,
  instancesOnSameAccount,
} from "./usageLimits.ts";

/** Longer than a few default health checks, so a missed one does not make every reading unknown. */
export const SUBSCRIPTION_READING_MAX_AGE_MS = 15 * 60_000;

const PAID_AUTH_TYPES: ReadonlySet<string | undefined> = new Set([
  "apiKey",
  "amazonBedrock",
  "bedrock",
  "customEndpoint",
]);

/**
 * The plan limits a model draws on, or every plan limit of the account without a model. Spend caps
 * and credit balances are left out: they measure money, not subscription capacity. A driver not
 * listed here reports no limit this can vouch for.
 */
function planWindows(
  { driver, usageLimits }: ServerProvider,
  model: string | undefined,
): readonly ServerProviderUsageWindow[] {
  const windows = usageLimits?.windows ?? [];
  const only = (...ids: readonly string[]) => windows.filter((window) => ids.includes(window.id));
  switch (driver) {
    case "claudeAgent":
      return windows.filter(
        (window) =>
          window.id !== "monthly_spend" &&
          (model === undefined || claudeWindowLimitsModel(window, model)),
      );
    case "codex":
      // Spark has a limit of its own, which the Codex reading leaves out.
      return model?.includes("spark") ? [] : only("primary", "secondary");
    case "cursor": {
      if (model === undefined) return windows;
      const pool = only(
        /^(auto|default|grok|composer)/.test(model) ? "autoPercentUsed" : "apiPercentUsed",
      );
      return pool.length > 0 ? pool : only("totalPercentUsed");
    }
    case "antigravity":
      return model === undefined
        ? windows
        : windows.filter((window) => antigravityWindowLimitsModel(window, model));
    case "grok":
      return only("subscription");
    case "muse":
      return only("session", "weekly");
    case "opencode":
      return model === undefined || model.startsWith("opencode-go/")
        ? windows.filter((window) => window.id.startsWith("go_"))
        : [];
    default:
      return [];
  }
}

export type SubscriptionReading =
  | { readonly status: "current"; readonly windows: readonly ServerProviderUsageWindow[] }
  /** Too old, or the last check failed. Reading it again may help. */
  | { readonly status: "stale" }
  /** The account or model has no plan limit the provider reports, such as an API key. */
  | { readonly status: "unreported" };

export function readSubscription(
  provider: ServerProvider | undefined,
  now: number,
  model?: string,
): SubscriptionReading {
  const limits = provider?.usageLimits;
  if (
    !provider ||
    !limits ||
    limits.unavailable?.reason === "unsupported" ||
    provider.auth.endpoint !== undefined ||
    PAID_AUTH_TYPES.has(provider.auth.type)
  ) {
    return { status: "unreported" };
  }
  // A failed first check can still carry the few windows a running session streamed.
  const age = now - Date.parse(limits.checkedAt);
  // Settings uses the start of the current minute, so a new sample can be up to a minute ahead.
  if (limits.unavailable || !(age > -60_000 && age <= SUBSCRIPTION_READING_MAX_AGE_MS)) {
    return { status: "stale" };
  }
  const windows = planWindows(provider, model);
  return windows.length === 0 ? { status: "unreported" } : { status: "current", windows };
}

export type SubscriptionCapacity =
  | { readonly status: "available" | "stale" | "unreported" }
  | {
      readonly status: "reserved";
      readonly limit: NonNullable<DelegatedTaskReserveCheck["limit"]>;
    };

const resetTime = (window: ServerProviderUsageWindow) => Date.parse(window.resetsAt ?? "");

/** Whether a new task may start on this model while `reservePercent` of each plan limit is kept. */
export function subscriptionCapacity(input: {
  readonly provider: ServerProvider | undefined;
  readonly model: string;
  readonly reservePercent: number;
  readonly now: number;
}): SubscriptionCapacity {
  const reading = readSubscription(input.provider, input.now, input.model);
  if (reading.status !== "current") return { status: reading.status };
  // All held limits must reset before the account frees up, so the last one to reset explains it.
  // One without a reset time could be that one.
  const [held] = reading.windows
    .filter(
      (window) =>
        100 - window.usedPercent <= input.reservePercent && !(resetTime(window) <= input.now),
    )
    .sort((left, right) => (resetTime(right) || Infinity) - (resetTime(left) || Infinity) || 0);
  if (held === undefined) return { status: "available" };
  return {
    status: "reserved",
    limit: {
      label: held.label,
      remainingPercent: Math.round(100 - held.usedPercent),
      ...(held.resetsAt === undefined ? {} : { resetsAt: held.resetsAt }),
    },
  };
}

/** The percent to keep on an instance's account, or 0 when the user reserved none of it. */
export function accountReservePercent(
  accounts: DelegatedTaskReserve["accounts"],
  providers: readonly ServerProvider[],
  instanceId: ProviderInstanceId,
): number {
  return Math.max(
    0,
    ...instancesOnSameAccount(providers, instanceId).map((id) => accounts[id] ?? 0),
  );
}
