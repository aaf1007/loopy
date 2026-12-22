import {
  resolveProjectProviderInstanceEnabled,
  type EnvironmentId,
  type ModelSelection,
  type ServerConfig,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";
import { buildModelOptions, type ModelOption } from "../../lib/modelOptions";
import type { ScopedMobileSettingsTarget } from "./settings-scoped-server";

export type DefaultModelSetting = keyof Pick<
  ServerSettings,
  "defaultModelSelection" | "fallbackModelSelection"
>;

export type ProvidersByEnvironment = ReadonlyMap<EnvironmentId, ReadonlyArray<ServerProvider>>;

/** Settings targets leave provider status out, because it changes far more often. */
export function modelConfig(
  target: ScopedMobileSettingsTarget,
  providers: ProvidersByEnvironment,
): ServerConfig {
  return {
    ...target.environment.serverConfig,
    providers: providers.get(target.environment.environmentId) ?? [],
  };
}

function runnableModels(config: ServerConfig, target: ScopedMobileSettingsTarget) {
  // Hiding a model only shortens pickers; it still runs.
  return buildModelOptions(config, null, undefined, target.projectId, true);
}

/** The saved model's name, and why new threads cannot use it when its provider is off or gone. */
export function describeSavedModel(
  target: ScopedMobileSettingsTarget,
  providers: ProvidersByEnvironment,
  selection: ModelSelection,
  resolve: MessageResolver = m,
): { readonly label: string; readonly unavailable: string | null } {
  const config = modelConfig(target, providers);
  const { instanceId, model } = selection;
  const option = buildModelOptions(config, selection, undefined, target.projectId, true).find(
    (entry) => entry.selection.instanceId === instanceId && entry.selection.model === model,
  );
  const label = option?.label ?? model;
  if (option && runnableModels(config, target).some((entry) => entry.key === option.key)) {
    return { label, unavailable: null };
  }
  if (!config.providers.some((provider) => provider.instanceId === instanceId)) {
    return {
      label,
      unavailable: resolve(msg("This provider is not available on this environment.")),
    };
  }
  const provider = option?.providerLabel ?? instanceId;
  return {
    label,
    unavailable: resolveProjectProviderInstanceEnabled(
      config.settings,
      target.projectId,
      instanceId,
    )
      ? resolve(msg("{provider} is unavailable.", { provider }))
      : resolve(msg("{provider} is turned off.", { provider })),
  };
}

/** The first selected environment that cannot run `option`, which then cannot be saved to all. */
export function environmentWithoutModel(
  targets: readonly ScopedMobileSettingsTarget[],
  providers: ProvidersByEnvironment,
  option: Pick<ModelOption, "key" | "providerDriver">,
): string | null {
  return (
    targets.find(
      (target) =>
        !runnableModels(modelConfig(target, providers), target).some(
          (entry) => entry.key === option.key && entry.providerDriver === option.providerDriver,
        ),
    )?.environment.label ?? null
  );
}
