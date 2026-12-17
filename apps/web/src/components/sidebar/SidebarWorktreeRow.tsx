import { checkoutLabel } from "@t3tools/client-runtime/state/worktrees";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  PlusIcon,
} from "lucide-react";
import { cn } from "~/lib/utils";
import { useEnvironmentScope } from "../../state/session";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { countThreadsNeedingYou } from "./projectsLayout.logic";
import { ProjectsLayoutStatusDot } from "./ProjectsLayoutStatusDot";
import type { SidebarCheckout } from "./useSidebarWorktrees";

export function worktreeRowId(key: string) {
  return `worktree:${key}`;
}

export function SidebarWorktreeRow(props: {
  readonly checkout: SidebarCheckout;
  readonly expanded: boolean;
  readonly active: boolean;
  readonly parent: string;
  readonly showMachine: boolean;
  readonly toggle: (key: string, expanded: boolean) => void;
  readonly onNewThread: (checkout: SidebarCheckout) => void;
}) {
  const gt = useGT();
  const { checkout, expanded } = props;
  const { path, branch, threads, project, availability } = checkout;
  const canStart = useEnvironmentScope(project.environmentId, AuthOrchestrationOperateScope);
  const rowId = worktreeRowId(checkout.key);
  const folder = path.split(/[\\/]/).at(-1) || path;
  const name = checkoutLabel(checkout);
  const activity = [...threads, ...checkout.shelfThreads];
  const needsYou = countThreadsNeedingYou(activity);
  const working = activity.some(isThreadWorking);
  const warning =
    availability === "missing"
      ? gt("Checkout unavailable")
      : availability === "unknown"
        ? gt("Checkout unverified")
        : null;
  const count = threads.length;
  const threadCount = gt("{count, plural, one {{count} thread} other {{count} threads}}", {
    count,
  });
  const newLabel = gt("New thread in {checkout}", { checkout: name });
  const FolderIcon = branch ? GitBranchIcon : GitCommitHorizontalIcon;
  return (
    <li className="group/checkout relative list-none ps-5.5 before:pointer-events-none before:absolute before:inset-y-0 before:left-3.5 before:w-px before:bg-sidebar-border">
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              data-sidebar-row={rowId}
              data-sidebar-parent={props.parent}
              data-testid="sidebar-worktree"
              aria-current={props.active ? "location" : undefined}
              onClick={() => props.toggle(checkout.key, expanded)}
              aria-expanded={expanded}
              className="flex h-8 w-full cursor-pointer items-center gap-1.5 rounded-(--control-radius) ps-2.5 pe-8 text-left text-sm text-sidebar-foreground outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            />
          }
        >
          <FolderIcon
            aria-hidden
            className={cn(
              "size-3.5 shrink-0",
              props.active ? "text-primary" : "text-sidebar-muted-foreground",
            )}
          />
          <span className="min-w-0 truncate font-medium">{name}</span>
          <ChevronRightIcon
            aria-hidden
            className={cn(
              "size-3 shrink-0 text-sidebar-muted-foreground/70",
              expanded && "rotate-90",
            )}
          />
          {props.showMachine ? (
            <span className="min-w-0 truncate text-xs text-sidebar-muted-foreground">
              {project.environmentLabel ?? folder}
            </span>
          ) : null}
          <span className="flex-1" />
          {warning ? (
            <span className="max-w-20 truncate text-2xs text-warning-foreground">{warning}</span>
          ) : needsYou > 0 || working ? (
            <ProjectsLayoutStatusDot
              dot={needsYou > 0 ? "attention" : "working"}
              label={needsYou > 0 ? gt("Needs your attention") : gt("Working")}
            />
          ) : null}
          <span
            aria-label={threadCount}
            className="text-xs tabular-nums text-sidebar-muted-foreground"
          >
            {count}
          </span>
        </TooltipTrigger>
        <TooltipPopup side="right">
          <div>{name}</div>
          <div>{project.environmentLabel}</div>
          <div className="max-w-80 break-all">{path}</div>
          <div>{warning ?? threadCount}</div>
        </TooltipPopup>
      </Tooltip>
      {canStart && !warning ? (
        <span className="absolute inset-y-0 right-1 flex items-center">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  data-sidebar-action-for={rowId}
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={newLabel}
                  onClick={() => props.onNewThread(checkout)}
                />
              }
            >
              <PlusIcon aria-hidden />
            </TooltipTrigger>
            <TooltipPopup>{newLabel}</TooltipPopup>
          </Tooltip>
        </span>
      ) : null}
    </li>
  );
}

/** Lists, on request, the checkouts with no unsettled thread, draft or open conversation. */
export function SidebarInactiveWorktreesRow(props: {
  readonly projectKey: string;
  readonly parent: string;
  readonly count: number;
  readonly shown: boolean;
  readonly toggle: (projectKey: string) => void;
}) {
  const gt = useGT();
  const Icon = props.shown ? ChevronUpIcon : ChevronDownIcon;
  return (
    <li className="relative list-none ps-5.5 before:pointer-events-none before:absolute before:inset-y-0 before:left-3.5 before:w-px before:bg-sidebar-border">
      <button
        type="button"
        data-sidebar-row={`worktrees:inactive:${props.projectKey}`}
        data-sidebar-parent={props.parent}
        aria-expanded={props.shown}
        onClick={() => props.toggle(props.projectKey)}
        className="flex h-7 w-full cursor-pointer items-center gap-1.5 rounded-(--control-radius) ps-2.5 pe-2 text-left text-xs text-sidebar-muted-foreground outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <Icon aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0 truncate">
          {props.shown
            ? gt("Show fewer worktrees")
            : gt(
                "{count, plural, one {Show {count} more worktree} other {Show {count} more worktrees}}",
                { count: props.count },
              )}
        </span>
      </button>
    </li>
  );
}
