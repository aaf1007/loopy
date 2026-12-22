import {
  DEFAULT_SERVER_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
  resolveProviderInstanceEnabled,
  type ManagedPolicySummary,
  type ServerProvider,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { planProviderSwitch, switchableProviders } from "./provider-switches";

const CLAUDE_WORK = {
  instanceId: ProviderInstanceId.make("claude_work"),
  driver: ProviderDriverKind.make("claudeAgent"),
};
const plan = (input: Partial<Parameters<typeof planProviderSwitch>[0]>) =>
  planProviderSwitch({
    settings: DEFAULT_SERVER_SETTINGS,
    policy: undefined,
    provider: CLAUDE_WORK,
    enabled: false,
    canWriteSettings: true,
    ...input,
  });

describe("switchableProviders", () => {
  it("leaves out drivers that are off and were never set up", () => {
    const provider = (instanceId: string, enabled: boolean) =>
      ({ instanceId, driver: instanceId, enabled }) as unknown as ServerProvider;
    const providers = [
      provider("codex", false),
      provider("claudeAgent", false),
      provider("cursor", true),
      provider("grok", false),
      provider("opencode", false),
    ];
    const providerInstances = {
      [ProviderInstanceId.make("grok")]: {
        driver: ProviderDriverKind.make("grok"),
        enabled: false,
      },
    };

    expect(
      switchableProviders(providers, providerInstances).map((entry) => entry.instanceId),
    ).toEqual(["codex", "claudeAgent", "cursor", "grok"]);
  });
});

describe("planProviderSwitch", () => {
  it("creates the entry of a provider nobody configured", () => {
    expect(plan({ enabled: true })).toEqual({
      patch: {},
      providerInstanceMutation: {
        operation: "upsert",
        instanceId: "claude_work",
        instance: { driver: "claudeAgent", enabled: true },
      },
    });
  });

  it("turns on a provider that an older flag in its config also keeps off", () => {
    const stored = {
      driver: CLAUDE_WORK.driver,
      displayName: "Work",
      enabled: false,
      config: { enabled: false, homePath: "~/.claude-work" },
    };
    const { providerInstanceMutation } = plan({
      enabled: true,
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        providerInstances: { [CLAUDE_WORK.instanceId]: stored },
      },
    });

    expect(providerInstanceMutation).toEqual({
      operation: "upsert",
      instanceId: "claude_work",
      instance: {
        ...stored,
        enabled: true,
        config: { enabled: true, homePath: "~/.claude-work" },
      },
    });
    expect(
      providerInstanceMutation.operation !== "remove" &&
        resolveProviderInstanceEnabled(providerInstanceMutation.instance),
    ).toBe(true);
  });

  describe("when it writes generated text", () => {
    const settings = {
      ...DEFAULT_SERVER_SETTINGS,
      textGenerationModelSelection: { instanceId: CLAUDE_WORK.instanceId, model: "haiku" },
    };
    const lockedPolicy: ManagedPolicySummary = {
      organization: "Example",
      lockedSettings: ["textGenerationModelSelection"],
    };

    it("moves generated text back to the default model as it turns off", () => {
      expect(plan({ settings }).patch).toEqual({
        textGenerationModelSelection: DEFAULT_SERVER_SETTINGS.textGenerationModelSelection,
      });
    });

    it.each([
      ["it turns on", { enabled: true }],
      ["the session cannot write settings", { canWriteSettings: false }],
      ["a policy locks the text model", { policy: lockedPolicy }],
    ])("leaves the text model alone when %s", (_name, input) => {
      expect(plan({ settings, ...input }).patch).toEqual({});
    });
  });
});
