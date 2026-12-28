import { useAtomValue } from "@effect/atom-react";
import { resolveProviderInstanceDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import type { EnvironmentId, ProviderInstanceId } from "@t3tools/contracts";
import { providersIgnoringCheckedAtAtom } from "~/state/server";

export function WorkerProvider({
  environmentId,
  instanceId,
}: {
  environmentId: EnvironmentId;
  instanceId: ProviderInstanceId;
}) {
  return useAtomValue(providersIgnoringCheckedAtAtom(environmentId), (providers) => {
    const provider = providers.find((item) => item.instanceId === instanceId);
    return provider ? resolveProviderInstanceDisplayName(provider) : instanceId;
  });
}
