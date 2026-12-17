import { useGT } from "gt-react";
import {
  CheckIcon,
  CircleIcon,
  CircleAlertIcon,
  CircleHelpIcon,
  ClockIcon,
  LockIcon,
  SquareIcon,
  PanelRightIcon,
  ChevronRightIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "~/lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import type { subagentState } from "./projectsLayout.logic";
import { WorktreeName } from "./WorktreeName";

export function SidebarAgentToggle({
  groupKey,
  parentKey,
  expanded,
  selected,
  needsYou,
  label,
  onToggle,
}: {
  groupKey?: string;
  parentKey?: string;
  expanded: boolean;
  selected?: boolean;
  needsYou?: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      data-sidebar-row={groupKey}
      data-sidebar-parent={parentKey}
      aria-expanded={expanded}
      aria-current={selected && !expanded ? "page" : undefined}
      onClick={onToggle}
      className="flex h-5 w-full cursor-pointer items-center gap-1 rounded-sm px-1 text-xs text-sidebar-muted-foreground outline-none hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <ChevronRightIcon className={cn("size-3 shrink-0", expanded && "rotate-90")} />
      <span
        className={cn(
          "truncate",
          needsYou && "text-warning-foreground",
          selected && !expanded && "font-medium text-sidebar-foreground",
        )}
      >
        {label}
      </span>
    </button>
  );
}

export function SidebarAgentRow({
  childKey,
  groupKey,
  active,
  title,
  branch,
  state,
  description,
  readOnly,
  onOpen,
  onOpenBeside,
  provider,
}: {
  childKey?: string;
  groupKey?: string;
  active: boolean;
  title: string;
  branch: string | null;
  state: ReturnType<typeof subagentState>;
  description: string;
  readOnly?: boolean;
  onOpen: () => void;
  onOpenBeside?: () => void;
  provider: ReactNode;
}) {
  const gt = useGT();
  const Icon = {
    preparing: ClockIcon,
    working: CircleIcon,
    needsYou: CircleHelpIcon,
    done: CheckIcon,
    stopped: SquareIcon,
    failed: CircleAlertIcon,
  }[state];
  return (
    <div
      className={cn(
        "group/agent relative flex min-h-7 items-center rounded-(--control-radius)",
        active ? "bg-sidebar-row-active text-sidebar-foreground" : "hover:bg-sidebar-row-hover",
      )}
    >
      <Tooltip>
        <TooltipTrigger
          render={<button type="button" />}
          data-sidebar-row={childKey}
          data-sidebar-parent={groupKey}
          aria-current={active ? "page" : undefined}
          aria-label={description}
          onClick={onOpen}
          className="flex min-h-7 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 pe-6 text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {provider}
          <span className="flex min-w-0 flex-1 flex-col @[17rem]:flex-row @[17rem]:items-baseline @[17rem]:gap-2">
            <span className="flex-1 truncate">{title}</span>
            {branch && (
              <span className="flex min-w-0 font-mono text-2xs leading-3.5 text-sidebar-muted-foreground @[17rem]:max-w-[42%]">
                <WorktreeName name={branch} />
              </span>
            )}
          </span>
          {readOnly && <LockIcon className="size-3 shrink-0 text-sidebar-muted-foreground" />}
          <Icon
            aria-hidden
            className={cn(
              "absolute end-1.5 size-3 text-sidebar-muted-foreground pointer-coarse:static pointer-coarse:shrink-0",
              onOpenBeside &&
                "pointer-fine:group-focus-within/agent:invisible pointer-fine:group-hover/agent:invisible",
              state === "working" && "size-2 fill-current text-primary",
              state === "needsYou" && "text-warning-foreground",
              state === "failed" && "text-error-foreground",
            )}
          />
        </TooltipTrigger>
        <TooltipPopup side="right">{description}</TooltipPopup>
      </Tooltip>
      {onOpenBeside && (
        <Tooltip>
          <TooltipTrigger
            render={<button type="button" />}
            aria-label={gt("Open beside this thread")}
            data-sidebar-action-for={childKey}
            className="absolute end-0 flex size-6 cursor-pointer items-center justify-center rounded-sm text-sidebar-muted-foreground hover:text-sidebar-foreground pointer-fine:opacity-0 pointer-fine:group-focus-within/agent:opacity-100 pointer-fine:group-hover/agent:opacity-100"
            onClick={onOpenBeside}
          >
            <PanelRightIcon className="size-3.5" />
          </TooltipTrigger>
          <TooltipPopup side="right">{gt("Open beside this thread")}</TooltipPopup>
        </Tooltip>
      )}
    </div>
  );
}
