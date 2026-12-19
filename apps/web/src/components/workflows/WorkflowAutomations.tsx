// M1 stub: M4 replaces this file with the real Automations tab; keep the export and props.
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { WorkflowsEmpty } from "./WorkflowRunsView";

export function WorkflowAutomations(_: {
  readonly environmentId: EnvironmentId;
  readonly projectId?: ProjectId;
}) {
  const gt = useGT();
  return (
    <WorkflowsEmpty
      title={gt("No automations yet")}
      description={gt("Schedules and event triggers for your workflows show here.")}
    />
  );
}
