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
  MessagesSquareIcon,
  CornerUpRightIcon,
  CodeXmlIcon,
  PlugIcon,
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
import { CodingRequest } from "./CodingRequest";
import { useCanRepair } from "./useProjectRepairs";
import { HomeActions } from "./HomeActions";
import { openBotPanel, showAppCatalog, startCodingProject } from "./botPanel";
import { useBots } from "./useBots";
import { requestFix } from "./usePrivateFix";

export interface ProjectComposerContext {
  contextStrip: ReactNode;
  branch: string | null;
  botId: string | undefined;
  offerFix: boolean;
  askTeam?: () => void;
  research?: () => void;
  continueFresh?: () => void;
  review?: () => void;
  hasAssignments?: boolean;
  personal?: boolean;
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
  const person = messenger && bot && bot.enabled ? bot : null;
  const agent = person && !project.personal && isCodingAgent(person) ? person : null;
  const lead = person && !person.membership && (project.personal || agent) ? person : null;
  const parent = scopeThreadRef(environmentId, threadId);
  const sideAccess = useSideAccess(environmentId);
  const assignments = !!lead && !draft && sideAccess && project.hasAssignments;
  const canRepair = useCanRepair(environmentId);
  const agents =
    project.personal && lead && canRepair && capabilities?.botProjectChats
      ? data?.bots.filter((item) => item.id !== lead.id && item.enabled && isCodingAgent(item))
      : null;
  const [request, setRequest] = useState<string | null>(null);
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
          {...(person && { "data-chat-options": true, sideOffset: 16, alignOffset: -7.5 })}
        >
          {project.askTeam && (
            <MenuItem onClick={project.askTeam}>
              <MessagesSquareIcon />
              {gt("Ask the team")}
            </MenuItem>
          )}
          {onAttach && (
            <MenuItem onClick={onAttach}>
              {person ? <ImageIcon /> : <PaperclipIcon />}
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
              {person ? <NotebookPenIcon /> : <BrainIcon />}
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
          {agents?.length ? (
            <MenuItem
              onClick={() => setRequest(JSON.stringify([environmentId, lead?.id, threadId]))}
            >
              <CornerUpRightIcon />
              {gt("Ask a coding agent")}
            </MenuItem>
          ) : null}
          {project.personal && lead && data && capabilities?.botProjectChats && (
            <MenuItem onClick={() => startCodingProject(environmentId, data)}>
              <CodeXmlIcon />
              {gt("Start a coding project")}
            </MenuItem>
          )}
          {project.personal && lead && (
            <>
              <MenuItem onClick={showAppCatalog}>
                <PlugIcon />
                {gt("Connect apps")}
              </MenuItem>
              <HomeActions
                environmentId={environmentId}
                threadId={threadId}
                botId={lead.id}
                research={project.research}
                menu
              />
            </>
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
          {controls && (!lead || (draft && !project.personal) || controls.expanded) && (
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
      {lead && agents && request === JSON.stringify([environmentId, lead.id, threadId]) && (
        <CodingRequest
          environmentId={environmentId}
          lead={lead}
          agents={agents}
          close={() => setRequest(null)}
        />
      )}
      {assignments && listing && <SideDirectory parent={parent} close={() => setListing(false)} />}
    </>
  );
}
