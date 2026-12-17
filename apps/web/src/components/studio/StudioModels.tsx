import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  ModelSelection,
  ProjectId,
  ProviderInstanceId,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import {
  getCustomModelOptionsByInstance,
  getTextGenerationModelOptionsByInstance,
} from "~/modelSelection";
import { providerInstanceEntriesFor, type ProviderInstanceEntry } from "~/providerInstances";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "~/state/server";
import { useTextGenerationTargets } from "~/textGenerators";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import type { ModelEsque } from "../chat/providerIconUtils";
import { Button } from "../ui/button";

export type StudioModelCatalog = {
  environmentId: EnvironmentId | null;
  entries: readonly ProviderInstanceEntry[];
  options: (
    selection: ModelSelection | undefined,
  ) => ReadonlyMap<ProviderInstanceId, readonly ModelEsque[]>;
};
/** Agent steps choose from the project's agents. Ask Agent uses text generation models. */
export type StudioModels = {
  steps: StudioModelCatalog;
  ask: StudioModelCatalog & { fallback: ModelSelection };
};

export function useStudioModels(environmentId: EnvironmentId, projectId: ProjectId): StudioModels {
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const fallback = resolveProjectSettings(settings, projectId).settings
    .textGenerationModelSelection;
  const targets = useTextGenerationTargets({
    environmentId,
    settings,
    providers: providers.filter((provider) => provider.supportsTextGeneration !== false),
    projectId,
    selections: [fallback],
  });
  return {
    steps: {
      environmentId,
      entries: providerInstanceEntriesFor(providers, settings, projectId),
      options: (selection) =>
        getCustomModelOptionsByInstance(
          settings,
          providers,
          selection?.instanceId,
          selection?.model,
        ),
    },
    ask: {
      environmentId,
      entries: targets.entries,
      options: (selection) =>
        getTextGenerationModelOptionsByInstance(
          settings,
          targets.providers,
          selection?.instanceId,
          selection?.model,
        ),
      fallback,
    },
  };
}

/** A chosen model whose provider is gone or turned off for the project. It is never swapped. */
export function missingModel(catalog: StudioModelCatalog, selection: ModelSelection | undefined) {
  return (
    !!selection &&
    !catalog.entries.some((entry) => entry.instanceId === selection.instanceId && entry.enabled)
  );
}

export function StudioModelPicker({
  catalog,
  label,
  value,
  fallback,
  fallbackLabel,
  disabled,
  change,
}: {
  catalog: StudioModelCatalog;
  label: string;
  value: ModelSelection | undefined;
  /** The model used without a choice, when it is known here. */
  fallback?: ModelSelection | undefined;
  /** Names the default when it depends on how a run starts. */
  fallbackLabel?: string;
  disabled: boolean;
  change: (value: ModelSelection | undefined) => void;
}) {
  const gt = useGT();
  const shown = value ?? fallback;
  const instanceId = shown?.instanceId ?? catalog.entries[0]?.instanceId;
  return (
    <div className="flex min-w-0 items-center gap-1">
      {instanceId ? (
        <ProviderModelPicker
          environmentId={catalog.environmentId}
          activeInstanceId={instanceId}
          model={shown?.model ?? ""}
          lockedProvider={null}
          instanceEntries={catalog.entries}
          modelOptionsByInstance={catalog.options(shown)}
          isComposerOwned={false}
          disabled={disabled}
          triggerAriaLabel={label}
          {...(!value && fallbackLabel ? { triggerLabel: fallbackLabel } : {})}
          onInstanceModelChange={(next, model) => change({ instanceId: next, model })}
        />
      ) : (
        <span className="text-sm text-muted-foreground">{fallbackLabel}</span>
      )}
      {value && !disabled && (
        <Button
          size="icon-xs"
          variant="ghost-muted"
          aria-label={gt("Use the default model")}
          onClick={() => change(undefined)}
        >
          <XIcon />
        </Button>
      )}
    </div>
  );
}
