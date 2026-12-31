import { AuthOrchestrationReadScope, type EnvironmentId, type ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { AlarmClockIcon, ListChecksIcon, WrenchIcon, type LucideIcon } from "lucide-react";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentScope } from "~/state/session";
import { Button } from "../ui/button";
import { MenuItem } from "../ui/menu";
import { openBrief } from "./botPanel";
import { requestFix, requestRepair, requestWatch } from "./usePrivateFix";
import { useCanRepair } from "./useProjectRepairs";
import { useCanWatch } from "./useProjectWatch";

export function HomeActions({
  environmentId,
  botId,
  threadId,
  menu,
}: {
  environmentId: EnvironmentId;
  botId: string;
  threadId: ThreadId;
  menu: boolean;
}) {
  const gt = useGT();
  const canWatch = useCanWatch(environmentId);
  const canRepair = useCanRepair(environmentId);
  const brief = useEnvironment(environmentId)?.serverConfig?.environment.capabilities.botBrief;
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  if (!canRead) return null;

  function action(label: string, Icon: LucideIcon, run: () => void) {
    return menu ? (
      <MenuItem onClick={run}>
        <Icon />
        {label}
      </MenuItem>
    ) : (
      <Button size="sm-pill" variant="outline" onClick={run}>
        {label}
      </Button>
    );
  }
  return (
    <>
      {brief &&
        action(gt("Brief me"), ListChecksIcon, () => {
          requestFix(null);
          openBrief({ environmentId, botId });
        })}
      {canRepair &&
        action(gt("Fix a project"), WrenchIcon, () => requestRepair({ environmentId, threadId }))}
      {canWatch &&
        action(gt("Daily check"), AlarmClockIcon, () => requestWatch({ environmentId, threadId }))}
    </>
  );
}
