import type { EnvironmentId } from "@t3tools/contracts";

import { useServerConfigs } from "../../state/entities";
import { useConnectedEnvironmentIds } from "../../state/environments";

/** The connected environments whose server has workflows turned on in Labs. */
export function useWorkflowEnvironmentIds(): ReadonlyArray<EnvironmentId> {
  const connectedIds = useConnectedEnvironmentIds();
  const configs = useServerConfigs();
  return connectedIds.filter((id) => configs.get(id)?.settings.workflowsEnabled === true);
}

/** Whether a connected server keeps saved workflows or runs them, so Workflows has something. */
export function useWorkflowsReachable(): boolean {
  const connectedIds = useConnectedEnvironmentIds();
  const configs = useServerConfigs();
  return connectedIds.some((id) => {
    const config = configs.get(id);
    return (
      config?.environment.capabilities.studioStorage === true ||
      config?.settings.workflowsEnabled === true
    );
  });
}
