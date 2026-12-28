import { useAtomValue } from "@effect/atom-react";
import { resolveProviderInstanceDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import type { EnvironmentId, ModelSelection } from "@t3tools/contracts";
import { providersIgnoringCheckedAtAtom } from "~/state/server";
import { workerModelName } from "./botAvailability";

export function WorkerProvider({
  environmentId,
  selection: { instanceId, model },
}: {
  environmentId: EnvironmentId;
  selection: Pick<ModelSelection, "instanceId" | "model">;
}) {
  return useAtomValue(providersIgnoringCheckedAtAtom(environmentId), (providers) => {
    const provider = providers.find((item) => item.instanceId === instanceId);
    const name = provider ? resolveProviderInstanceDisplayName(provider) : instanceId;
    return `${name} · ${workerModelName(provider?.models, model)}`;
  });
}
