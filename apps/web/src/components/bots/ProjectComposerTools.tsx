import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useMessengerShell } from "../ui/sidebar";
import { showChatPanel } from "./chatDock";
import { useEnvironment } from "~/state/environments";
import { chatIdentity } from "@t3tools/client-runtime/bot-jobs";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  UsersRoundIcon,
  BrainIcon,
  FlaskConicalIcon,
  PaperclipIcon,
  PlusIcon,
  RotateCcwIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../ui/button";
import { Menu, MenuCheckboxItem, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { openBotPanel } from "./botPanel";
import { useBots } from "./useBots";
import { requestFix } from "./usePrivateFix";

export interface ProjectComposerContext {
  contextStrip: ReactNode;
  branch: string | null;
  botId: string | undefined;
  offerFix: boolean;
  continueFresh?: () => void;
}

export function ProjectComposerTools({
  project,
  controls,
  environmentId,
  threadId,
  projectId,
  onAttach,
  draft,
}: {
  project: ProjectComposerContext;
  controls: { expanded: boolean; toggle: () => void } | null;
  environmentId: EnvironmentId;
  projectId: ProjectId | null;
  threadId: ThreadId;
  onAttach: (() => void) | undefined;
  draft: boolean;
}) {
  const gt = useGT();
  const { data, manage } = useBots(environmentId, !!project.botId);
  const bot = manage && chatIdentity(data, project.botId);
  const teams = useEnvironment(environmentId)?.serverConfig?.environment.capabilities.botTeams;
  const messenger = useMessengerShell();
  const attach = gt("Attach files");
  if (!bot && !project.offerFix && !controls) {
    if (!onAttach) return null;
    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              size="icon-circle"
              variant="ghost-muted"
              aria-label={attach}
              onPointerDown={(event) => event.preventDefault()}
              onClick={onAttach}
            />
          }
        >
          <PlusIcon />
        </TooltipTrigger>
        <TooltipPopup>{attach}</TooltipPopup>
      </Tooltip>
    );
  }
  return (
    <Menu>
      <MenuTrigger
        render={<Button size="icon-circle" variant="ghost-muted" aria-label={gt("Chat tools")} />}
      >
        <PlusIcon />
      </MenuTrigger>
      <MenuPopup
        side="top"
        align="start"
        {...(messenger && bot && { variant: "messenger" as const })}
      >
        {onAttach && (
          <MenuItem onClick={onAttach}>
            <PaperclipIcon />
            {attach}
          </MenuItem>
        )}
        {bot && (
          <MenuItem
            onClick={() =>
              openBotPanel({
                environmentId,
                botId: bot.id,
                ...(bot.membership && { memberOf: bot.membership.leadId }),
                ...(projectId && { projectId }),
                ...(!draft && { threadId }),
                tab: "memory",
              })
            }
          >
            <BrainIcon />
            {gt("Memory", { $context: "saved bot notes" })}
          </MenuItem>
        )}
        {bot &&
          data?.bots.some(
            (item) => item.id === (bot.membership?.leadId ?? bot.id) && item.enabled,
          ) &&
          teams && (
            <MenuItem
              onClick={() =>
                messenger
                  ? showChatPanel(scopeThreadRef(environmentId, threadId), {
                      kind: "team",
                      leadId: bot.membership?.leadId ?? bot.id,
                    })
                  : openBotPanel({
                      environmentId,
                      teamFor: bot.membership?.leadId ?? bot.id,
                      ...(projectId && { projectId }),
                    })
              }
            >
              <UsersRoundIcon />
              {gt("Team")}
            </MenuItem>
          )}
        {bot && project.continueFresh && (
          <MenuItem onClick={project.continueFresh}>
            <RotateCcwIcon />
            {gt("Continue fresh")}
          </MenuItem>
        )}
        {controls && (
          <MenuCheckboxItem checked={controls.expanded} onCheckedChange={controls.toggle}>
            {gt("More composer controls")}
          </MenuCheckboxItem>
        )}
        {project.offerFix && (
          <MenuItem onClick={() => requestFix({ environmentId, threadId })}>
            <FlaskConicalIcon />
            {gt("Checkout demo")}
          </MenuItem>
        )}
      </MenuPopup>
    </Menu>
  );
}
