import { useGT } from "gt-react";
import {
  CheckCheckIcon,
  CheckIcon,
  CircleIcon,
  CircleAlertIcon,
  CircleHelpIcon,
  ClockIcon,
  LockIcon,
  SquareIcon,
  Undo2Icon,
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
  indicator,
  label,
  onToggle,
  action,
}: {
  groupKey?: string;
  parentKey?: string;
  expanded: boolean;
  selected?: boolean;
  needsYou?: boolean;
  indicator?: ReactNode;
  label: string;
  onToggle: () => void;
  /** A trailing hover action, such as settling every agent the line counts. */
  action?: { readonly label: string; readonly onSelect: () => void } | undefined;
}) {
  const toggle = (
    <button
      type="button"
      data-sidebar-row={groupKey}
      data-sidebar-parent={parentKey}
      aria-expanded={expanded}
      aria-current={selected && !expanded ? "page" : undefined}
      onClick={onToggle}
      className={cn(
        "flex h-5 w-full cursor-pointer items-center gap-1 rounded-sm px-1 text-xs text-sidebar-muted-foreground outline-none hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        action && "pe-6",
      )}
    >
      <ChevronRightIcon className={cn("size-3 shrink-0", expanded && "rotate-90")} />
      {indicator}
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
  if (!action) return toggle;
  return (
    <div className="group/agent-toggle relative">
      {toggle}
      <Tooltip>
        <TooltipTrigger
          render={<button type="button" />}
          aria-label={action.label}
          data-sidebar-action-for={groupKey}
          className="absolute end-0 top-0 flex size-5 cursor-pointer items-center justify-center rounded-sm text-sidebar-muted-foreground outline-none hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-fine:opacity-0 pointer-fine:group-hover/agent-toggle:opacity-100 pointer-fine:group-has-[:focus-visible]/agent-toggle:opacity-100"
          onClick={action.onSelect}
        >
          <CheckCheckIcon className="size-3" />
        </TooltipTrigger>
        <TooltipPopup side="right">{action.label}</TooltipPopup>
      </Tooltip>
    </div>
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
  settleAction,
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
  /** Settle for a finished agent, Un-settle for a settled one. */
  settleAction?: { readonly settled: boolean; readonly onSelect: () => void } | undefined;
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
              settleAction &&
                "pointer-fine:group-hover/agent:invisible pointer-fine:group-has-[:focus-visible]/agent:invisible",
              state === "working" && "size-2 fill-current text-primary",
              state === "needsYou" && "text-warning-foreground",
              state === "failed" && "text-error-foreground",
            )}
          />
        </TooltipTrigger>
        <TooltipPopup side="right">{description}</TooltipPopup>
      </Tooltip>
      {settleAction && (
        <Tooltip>
          <TooltipTrigger
            render={<button type="button" />}
            aria-label={settleAction.settled ? gt("Un-settle thread") : gt("Settle thread")}
            data-sidebar-action-for={childKey}
            className="absolute end-0 flex size-6 cursor-pointer items-center justify-center rounded-sm text-sidebar-muted-foreground outline-none hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring pointer-fine:opacity-0 pointer-fine:group-hover/agent:opacity-100 pointer-fine:group-has-[:focus-visible]/agent:opacity-100"
            onClick={settleAction.onSelect}
          >
            {settleAction.settled ? (
              <Undo2Icon className="size-3.5" />
            ) : (
              <CheckIcon className="size-3" />
            )}
          </TooltipTrigger>
          <TooltipPopup side="right">
            {settleAction.settled ? gt("Un-settle thread") : gt("Settle thread")}
          </TooltipPopup>
        </Tooltip>
      )}
    </div>
  );
}
