import {
  DEFAULT_SERVER_SETTINGS,
  isManagedSettingPath,
  ProviderDriverKind,
  type ManagedPolicySummary,
  type ProviderInstanceConfig,
  type ProviderInstanceMutation,
  type ServerProvider,
  type ServerSettings,
  type ServerSettingsPatch,
} from "@t3tools/contracts";

import { CLAUDE_DRIVER } from "./claude-accounts";

const CODEX_DRIVER = ProviderDriverKind.make("codex");

/** Servers report every driver they know; like web, leave out the ones nobody set up. */
export function switchableProviders(
  providers: readonly ServerProvider[],
  providerInstances: ServerSettings["providerInstances"],
): readonly ServerProvider[] {
  return providers.filter(
    (provider) =>
      provider.driver === CODEX_DRIVER ||
      provider.driver === CLAUDE_DRIVER ||
      provider.enabled ||
      Object.hasOwn(providerInstances, provider.instanceId),
  );
}

/** The write that turns a provider on or off, keeping everything else stored for it. */
export function planProviderSwitch(input: {
  readonly settings: Pick<ServerSettings, "providerInstances" | "textGenerationModelSelection">;
  readonly policy: ManagedPolicySummary | undefined;
  readonly provider: Pick<ServerProvider, "instanceId" | "driver">;
  readonly enabled: boolean;
  readonly canWriteSettings: boolean;
}): {
  readonly patch: ServerSettingsPatch;
  readonly providerInstanceMutation: ProviderInstanceMutation;
} {
  const { settings, enabled } = input;
  const { instanceId, driver } = input.provider;
  const current: ProviderInstanceConfig = Object.hasOwn(settings.providerInstances, instanceId)
    ? settings.providerInstances[instanceId]!
    : { driver };
  const { config } = current;
  // Older settings keep a second flag in `config`, and either one being false turns it off.
  const configOff =
    config !== null && typeof config === "object" && "enabled" in config && !config.enabled;
  // Generated titles and commit messages would otherwise fail on the provider just turned off.
  const resetTextGeneration =
    !enabled &&
    settings.textGenerationModelSelection.instanceId === instanceId &&
    input.canWriteSettings &&
    !isManagedSettingPath(input.policy, "textGenerationModelSelection");
  return {
    patch: resetTextGeneration
      ? { textGenerationModelSelection: DEFAULT_SERVER_SETTINGS.textGenerationModelSelection }
      : {},
    providerInstanceMutation: {
      operation: "upsert",
      instanceId,
      instance: {
        ...current,
        enabled,
        ...(enabled && configOff ? { config: { ...config, enabled: true } } : {}),
      },
    },
  };
}
