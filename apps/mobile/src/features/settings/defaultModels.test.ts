import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { describeSavedModel, environmentWithoutModel } from "./defaultModels";
import type { SettingsTarget } from "./settings-environment-filter";
import { resolveMobileSettingsTargets } from "./settings-scoped-server";

const CODEX = ProviderInstanceId.make("codex");
const LOCAL = EnvironmentId.make("local");
const SAVED = { instanceId: CODEX, model: "large" };

function saved(input: {
  readonly provider?: Partial<ServerProvider> | null;
  readonly enabled?: boolean;
  readonly hidden?: boolean;
}) {
  const targets = resolveMobileSettingsTargets(
    [
      {
        environmentId: LOCAL,
        label: "Local",
        serverConfig: {
          settings: {
            ...DEFAULT_SERVER_SETTINGS,
            providerInstances: {
              [CODEX]: {
                driver: ProviderDriverKind.make("codex"),
                enabled: input.enabled ?? true,
              },
            },
            providerModelPreferences: input.hidden
              ? { [CODEX]: { hiddenModels: ["large"], modelOrder: [] } }
              : {},
          },
        },
      } as unknown as SettingsTarget,
    ],
    null,
  );
  const provider = {
    instanceId: CODEX,
    driver: "codex",
    enabled: input.enabled ?? true,
    installed: true,
    auth: { status: "authenticated" },
    models: [{ slug: "large", name: "Large", isCustom: false, capabilities: null }],
    ...input.provider,
  } as unknown as ServerProvider;
  const providers = new Map([[LOCAL, input.provider === null ? [] : [provider]]]);
  return { targets, providers };
}

describe("a saved default model", () => {
  it.each([
    { name: "that runs", input: {}, label: "Large", unavailable: null },
    { name: "hidden from pickers", input: { hidden: true }, label: "Large", unavailable: null },
    {
      name: "whose provider is off",
      input: { enabled: false },
      label: "Large",
      unavailable: "Codex is turned off.",
    },
    {
      name: "whose provider is signed out",
      input: { provider: { auth: { status: "unauthenticated" } } } as const,
      label: "Large",
      unavailable: "Codex is unavailable.",
    },
    {
      name: "whose provider is gone",
      input: { provider: null },
      label: "large",
      unavailable: "This provider is not available on this environment.",
    },
  ])("$name", ({ input, label, unavailable }) => {
    const { targets, providers } = saved(input);
    expect(describeSavedModel(targets[0]!, providers, SAVED)).toEqual({ label, unavailable });
    expect(
      environmentWithoutModel(targets, providers, { key: "codex:large", providerDriver: "codex" }),
    ).toBe(unavailable === null ? null : "Local");
  });
});
