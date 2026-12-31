import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useMessengerShell } from "../ui/sidebar";
import { activeTeam, showChatPanel, useSideAccess } from "./chatDock";
import { SideDirectory } from "./SideDirectory";
import { useEnvironment } from "~/state/environments";
import { chatIdentity } from "@t3tools/client-runtime/bot-jobs";
import {
  isCodingAgent,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  UsersIcon,
  ImageIcon,
  NotebookPenIcon,
  FileDiffIcon,
  MessageCircleIcon,
  Settings2Icon,
  SquarePenIcon,
  SquareTerminalIcon,
  BrainIcon,
  FlaskConicalIcon,
  PaperclipIcon,
  PlusIcon,
  RotateCcwIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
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
  review?: () => void;
  hasAssignments?: boolean;
}

export function ProjectComposerTools({
  project,
  terminal,
  controls,
  environmentId,
  threadId,
  projectId,
  onAttach,
  draft,
}: {
  project: ProjectComposerContext;
  terminal: { open: boolean; label: string | null; toggle: () => void } | null;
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
  const capabilities = useEnvironment(environmentId)?.serverConfig?.environment.capabilities;
  const messenger = useMessengerShell();
  const agent = messenger && bot && isCodingAgent(bot) && bot.enabled ? bot : null;
  const lead = agent && !agent.membership ? agent : null;
  const parent = scopeThreadRef(environmentId, threadId);
  const sideAccess = useSideAccess(environmentId);
  const assignments = !!lead && !draft && sideAccess && project.hasAssignments;
  const [listing, setListing] = useState(false);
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
    <>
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
          {...(agent && { "data-chat-options": true, sideOffset: 16, alignOffset: -7.5 })}
        >
          {onAttach && (
            <MenuItem onClick={onAttach}>
              {agent ? <ImageIcon /> : <PaperclipIcon />}
              {attach}
            </MenuItem>
          )}
          {bot && (
            <MenuItem
              onClick={() =>
                lead
                  ? showChatPanel(parent, { kind: "profile", leadId: lead.id, section: "memory" })
                  : openBotPanel({
                      environmentId,
                      botId: bot.id,
                      ...(bot.membership && { memberOf: bot.membership.leadId }),
                      ...(projectId && { projectId }),
                      ...(!draft && { threadId }),
                      tab: "memory",
                    })
              }
            >
              {agent ? <NotebookPenIcon /> : <BrainIcon />}
              {gt("Memory", { $context: "saved bot notes" })}
            </MenuItem>
          )}
          {assignments && (
            <MenuItem onClick={() => setListing(true)}>
              <MessageCircleIcon />
              {gt("Side chats")}
            </MenuItem>
          )}
          {bot &&
            data?.bots.some(
              (item) => item.id === (bot.membership?.leadId ?? bot.id) && item.enabled,
            ) &&
            capabilities?.botTeams && (
              <MenuItem
                onClick={() =>
                  messenger
                    ? showChatPanel(parent, {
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
                <UsersIcon />
                {lead && !activeTeam(data?.teammates, lead.id).length
                  ? gt("Create a team")
                  : gt("Team")}
              </MenuItem>
            )}
          {bot && project.continueFresh && (
            <MenuItem onClick={project.continueFresh}>
              <RotateCcwIcon />
              {gt("Continue fresh")}
            </MenuItem>
          )}
          {agent && capabilities?.botProjectChats && (
            <MenuItem onClick={() => openBotPanel({ environmentId, newChatFor: agent.id })}>
              <SquarePenIcon />
              {gt("New project chat")}
            </MenuItem>
          )}
          {agent && project.review && (
            <MenuItem onClick={project.review}>
              <FileDiffIcon />
              {gt("Changes")}
            </MenuItem>
          )}
          {agent && terminal && (
            <MenuItem onClick={terminal.toggle}>
              <SquareTerminalIcon />
              {terminal.open ? gt("Hide terminal") : gt("Terminal")}
              {terminal.label && (
                <span className="ms-auto rounded-md bg-(--chat-soft) px-1.5 py-0.5 text-2xs leading-tight font-medium">
                  {terminal.label}
                </span>
              )}
            </MenuItem>
          )}
          {lead && (
            <MenuItem onClick={() => showChatPanel(parent, { kind: "profile", leadId: lead.id })}>
              <Settings2Icon />
              {gt("Profile & model")}
            </MenuItem>
          )}
          {controls && (!lead || draft || controls.expanded) && (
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
      {assignments && listing && <SideDirectory parent={parent} close={() => setListing(false)} />}
    </>
  );
}
