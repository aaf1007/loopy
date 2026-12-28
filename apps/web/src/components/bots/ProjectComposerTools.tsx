import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { BrainIcon, FlaskConicalIcon, PaperclipIcon, PlusIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { openBotPanel } from "./botPanel";
import { useBots } from "./useBots";
import { requestFix } from "./usePrivateFix";

export interface ProjectComposerContext {
  contextStrip: ReactNode;
  branch: string | null;
  botId: string | undefined;
  offerFix: boolean;
}

export function ProjectComposerTools({
  project,
  environmentId,
  threadId,
  projectId,
  onAttach,
  draft,
}: {
  project: ProjectComposerContext;
  environmentId: EnvironmentId;
  projectId: ProjectId | null;
  threadId: ThreadId;
  onAttach: (() => void) | undefined;
  draft: boolean;
}) {
  const gt = useGT();
  const { data, manage } = useBots(environmentId, !!project.botId);
  const bot = manage && data?.bots.find((item) => item.id === project.botId);
  const attach = gt("Attach files");
  if (!bot && !project.offerFix) {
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
      <MenuPopup side="top" align="start">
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
