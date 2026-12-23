import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageLimits,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  accountReservePercent,
  readSubscription,
  SUBSCRIPTION_READING_MAX_AGE_MS,
  subscriptionCapacity,
} from "./subscriptionReserve.ts";

const now = Date.parse("2026-12-22T12:00:00.000Z");
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
const at = (hours: number) => iso(now + hours * 3_600_000);

const window = (id: string, remaining: number, resetsInHours?: number) => ({
  id,
  kind: "weekly" as const,
  label: id,
  usedPercent: 100 - remaining,
  ...(resetsInHours === undefined ? {} : { resetsAt: at(resetsInHours) }),
});

const provider = (
  driver: string,
  windows: ServerProviderUsageLimits["windows"],
  overrides: {
    readonly instanceId?: string;
    readonly auth?: Partial<ServerProvider["auth"]>;
    readonly limits?: Partial<ServerProviderUsageLimits>;
  } = {},
): ServerProvider => ({
  instanceId: ProviderInstanceId.make(overrides.instanceId ?? driver),
  driver: ProviderDriverKind.make(driver),
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  auth: { status: "authenticated", ...overrides.auth },
  checkedAt: at(0),
  models: [],
  slashCommands: [],
  skills: [],
  usageLimits: { checkedAt: at(0), windows, ...overrides.limits },
});

const capacity = (account: ServerProvider | undefined, model = "gpt-5.5", reservePercent = 20) =>
  subscriptionCapacity({ provider: account, model, reservePercent, now });

describe("subscriptionCapacity", () => {
  it.each([
    [21, "available"],
    [20, "reserved"],
    [8, "reserved"],
  ])("treats %i%% left of a 20%% reserve as %s", (remaining, status) => {
    expect(capacity(provider("codex", [window("secondary", remaining, 24)])).status).toBe(status);
  });

  it("frees the account once the held limit has reset since the reading", () => {
    expect(capacity(provider("codex", [window("secondary", 8, 1)])).status).toBe("reserved");
    expect(capacity(provider("codex", [window("secondary", 8, 0)])).status).toBe("available");
  });

  it("explains the held limit that takes longest to reset", () => {
    const primary = window("primary", 2, 3);
    expect(capacity(provider("codex", [primary, window("secondary", 8.4, 72)]))).toEqual({
      status: "reserved",
      limit: { label: "secondary", remainingPercent: 8, resetsAt: at(72) },
    });
    expect(capacity(provider("codex", [primary, window("secondary", 8)]))).toEqual({
      status: "reserved",
      limit: { label: "secondary", remainingPercent: 8 },
    });
  });

  it("never decides from an old, failed or missing reading", () => {
    const windows = [window("secondary", 8, 24)];
    const aged = (ageMs: number) =>
      provider("codex", windows, {
        limits: { checkedAt: iso(now - ageMs) },
      });
    expect(capacity(aged(SUBSCRIPTION_READING_MAX_AGE_MS)).status).toBe("reserved");
    expect(capacity(aged(SUBSCRIPTION_READING_MAX_AGE_MS + 1)).status).toBe("stale");
    expect(capacity(aged(-59_999)).status).toBe("reserved");
    expect(capacity(aged(-60_000)).status).toBe("stale");
    expect(capacity(provider("codex", windows, { limits: { checkedAt: "?" } })).status).toBe(
      "stale",
    );
    expect(
      capacity(provider("codex", windows, { limits: { unavailable: { reason: "probeFailed" } } }))
        .status,
    ).toBe("stale");
    expect(capacity(undefined).status).toBe("unreported");
    expect(capacity(provider("codex", [])).status).toBe("unreported");
  });

  it.each([
    ["claudeAgent", "claude-opus-5-6", ["seven_day_fable"], "unreported"],
    ["claudeAgent", "claude-fable-5-2", ["seven_day_fable"], "reserved"],
    ["claudeAgent", "claude-opus-5-6", ["seven_day"], "reserved"],
    ["claudeAgent", "claude-opus-5-6", ["monthly_spend"], "unreported"],
    ["codex", "gpt-5.3-codex-spark", ["secondary"], "unreported"],
    ["codex", "gpt-5.5", ["individual"], "unreported"],
    ["cursor", "composer-2", ["autoPercentUsed"], "reserved"],
    ["cursor", "gpt-5.5", ["totalPercentUsed"], "reserved"],
    ["antigravity", "claude-opus-5-5", ["gemini-weekly"], "unreported"],
    ["antigravity", "gemini-3.1-pro", ["gemini-weekly"], "reserved"],
    ["opencode", "opencode-go/big-pickle", ["go_weekly"], "reserved"],
    ["opencode", "opencode/big-pickle", ["go_weekly"], "unreported"],
    ["opencode", "opencode-go/big-pickle", ["budget_team"], "unreported"],
    ["grok", "grok-4", ["subscription"], "reserved"],
    ["muse", "muse-1", ["weekly"], "reserved"],
    ["pi", "anything", ["weekly"], "unreported"],
  ])("reads %s %s against %j as %s", (driver, model, ids, status) => {
    const windows = ids.map((id) => window(id, 8, 24));
    expect(capacity(provider(driver, windows), model).status).toBe(status);
  });

  it("uses the Cursor pool the model draws on, not the other one", () => {
    const cursor = provider("cursor", [
      window("autoPercentUsed", 8, 24),
      window("apiPercentUsed", 90, 24),
      window("totalPercentUsed", 8, 24),
    ]);
    expect(capacity(cursor, "gpt-5.5").status).toBe("available");
    expect(capacity(cursor, "composer-2").status).toBe("reserved");
  });

  it.each([
    { type: "apiKey" },
    { type: "bedrock" },
    { type: "customEndpoint" },
    { type: "pro", endpoint: "https://proxy.example" },
  ])("never vouches for paid or proxied access %o, even with plan windows", (auth) => {
    const windows = [window("seven_day", 90, 24)];
    expect(capacity(provider("claudeAgent", windows, { auth }), "claude-opus-5-6").status).toBe(
      "unreported",
    );
  });
});

it("lists every plan limit, without spend, when no model is named", () => {
  const reading = readSubscription(
    provider("claudeAgent", [
      window("five_hour", 60, 2),
      window("seven_day_fable", 8, 24),
      window("monthly_spend", 0),
    ]),
    now,
  );
  expect(reading.status === "current" && reading.windows.map(({ id }) => id)).toEqual([
    "five_hour",
    "seven_day_fable",
  ]);
});

it("shares a reserve between instances signed in to one account only", () => {
  const signedIn = (instanceId: string, email: string) =>
    provider("codex", [], { instanceId, auth: { email } });
  const providers = [
    signedIn("codex", "me@example.com"),
    signedIn("codex-copy", "ME@example.com"),
    signedIn("codex-work", "work@example.com"),
  ];
  const percent = (id: string) =>
    accountReservePercent(
      { [ProviderInstanceId.make("codex")]: 20, [ProviderInstanceId.make("codex-copy")]: 5 },
      providers,
      ProviderInstanceId.make(id),
    );
  expect([percent("codex"), percent("codex-copy"), percent("codex-work")]).toEqual([20, 20, 0]);
});
