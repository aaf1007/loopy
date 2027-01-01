import { AuthOrchestrationReadScope, type EnvironmentId, type ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  BookOpenIcon,
  AlarmClockIcon,
  ListChecksIcon,
  WrenchIcon,
  type LucideIcon,
} from "lucide-react";
import { useRef } from "react";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentScope } from "~/state/session";
import { Button } from "../ui/button";
import { MenuItem, MenuPopup, MenuSub, MenuSubTrigger } from "../ui/menu";
import { useCanWeekday } from "./useWeekday";
import { openBotPanel, openBrief } from "./botPanel";
import { requestFix, requestRepair, requestWatch } from "./usePrivateFix";
import { useCanRepair } from "./useProjectRepairs";
import { useCanWatch } from "./useProjectWatch";

export function HomeActions({
  environmentId,
  botId,
  threadId,
  menu,
  research,
}: {
  environmentId: EnvironmentId;
  botId: string;
  threadId: ThreadId;
  menu: boolean;
  research?: (() => void) | undefined;
}) {
  const gt = useGT();
  const popup = useRef<HTMLDivElement>(null);
  const weekday = useCanWeekday(environmentId);
  const canWatch = useCanWatch(environmentId);
  const canRepair = useCanRepair(environmentId);
  const brief = useEnvironment(environmentId)?.serverConfig?.environment.capabilities.botBrief;
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  if (!canRead || (!canWatch && !canRepair && !brief && !research)) return null;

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
  const actions = (
    <>
      {brief &&
        action(gt("Brief me"), ListChecksIcon, () => {
          requestFix(null);
          openBrief({ environmentId, botId });
        })}
      {research && action(gt("Research"), BookOpenIcon, research)}
      {weekday &&
        action(gt("Morning brief"), AlarmClockIcon, () =>
          openBotPanel({ environmentId, botId, weekday: true }),
        )}
      {canRepair &&
        action(gt("Fix a project"), WrenchIcon, () => requestRepair({ environmentId, threadId }))}
      {canWatch &&
        action(gt("Daily check"), AlarmClockIcon, () => requestWatch({ environmentId, threadId }))}
    </>
  );
  if (!menu) return actions;
  return (
    <MenuSub
      onOpenChangeComplete={(open) => {
        const list = popup.current;
        if (open && list && !list.contains(document.activeElement))
          list.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
      }}
    >
      <MenuSubTrigger openOnHover={false}>
        <AlarmClockIcon />
        {gt("Routine")}
      </MenuSubTrigger>
      <MenuPopup
        ref={popup}
        variant="messenger"
        data-chat-options
        side="inline-end"
        align="start"
        alignOffset={-8}
      >
        {actions}
      </MenuPopup>
    </MenuSub>
  );
}
