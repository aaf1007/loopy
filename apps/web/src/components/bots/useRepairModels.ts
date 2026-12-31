import { useAtomValue } from "@effect/atom-react";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { providerInstanceEntriesFor } from "~/providerInstances";
import { useEnvironment } from "~/state/environments";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "~/state/server";
import {
  type EnvironmentId,
  type ProjectId,
  type ModelSelection,
  supportsRepair,
} from "@t3tools/contracts";

export function useRepairModels(environmentId: EnvironmentId, projectId: ProjectId | null) {
  const host = useEnvironment(environmentId);
  const dev = !!host?.serverConfig?.environment.capabilities.privateFixes;
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const models = providerInstanceEntriesFor(providers, settings, projectId).filter(
    (entry) => entry.enabled && supportsRepair(entry.snapshot, undefined, dev),
  );
  const available = (selected: ModelSelection | null) =>
    models.some(
      (entry) =>
        entry.instanceId === selected?.instanceId &&
        supportsRepair(entry.snapshot, selected.model, dev),
    );
  return { models, available };
}
