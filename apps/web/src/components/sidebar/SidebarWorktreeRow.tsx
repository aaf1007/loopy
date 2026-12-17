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
  TriangleAlertIcon,
} from "lucide-react";
import { cn } from "~/lib/utils";
import { useEnvironmentScope } from "../../state/session";
import { Button } from "../ui/button";
import { MiddleTruncate } from "../ui/middle-truncate";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { countThreadsNeedingYou } from "./projectsLayout.logic";
import { ProjectsLayoutStatusDot } from "./ProjectsLayoutStatusDot";
import type { SidebarCheckout } from "./useSidebarWorktrees";

export function worktreeRowId(key: string) {
  return `worktree:${key}`;
}

function WorktreeName({ name }: { name: string }) {
  // With a descriptive suffix, clipping either end can hide the ticket entirely.
  const issue = /^(.*\/)?([a-z][a-z0-9]*-\d+)([-_.].+)$/i.exec(name);
  if (!issue) return <MiddleTruncate aria-hidden value={name} showTitle={false} />;
  const [, prefix, key, description] = issue;
  return (
    <span aria-hidden className="flex min-w-0 overflow-hidden whitespace-nowrap">
      {prefix && <span className="shrink-[999] truncate">{prefix}</span>}
      <span className="shrink-0">{key}</span>
      <span className="truncate">{description}</span>
    </span>
  );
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
  const showNewThread = canStart && !warning;
  // Below 12rem the row keeps only the name's end and status; the tooltip and the
  // accessible name keep the rest.
  return (
    <li className="group/checkout @container/checkout relative list-none ps-5.5 before:pointer-events-none before:absolute before:inset-y-0 before:left-3.5 before:w-px before:bg-sidebar-border">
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
              className={cn(
                "flex h-8 w-full cursor-pointer items-center gap-1.5 rounded-(--control-radius) ps-2.5 pe-2 text-left text-sm text-sidebar-foreground outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                showNewThread &&
                  "pointer-coarse:pe-8 pointer-fine:group-hover/checkout:pe-7 pointer-fine:group-has-[[data-sidebar-action-for]:focus]/checkout:pe-7",
              )}
            />
          }
        >
          <FolderIcon
            aria-hidden
            className={cn(
              "size-3.5 shrink-0 @max-[12rem]/checkout:hidden",
              props.active ? "text-primary" : "text-sidebar-muted-foreground",
            )}
          />
          <span className="sr-only">{name}</span>
          <span className="flex min-w-0 font-medium">
            <WorktreeName name={name} />
          </span>
          <ChevronRightIcon
            aria-hidden
            className={cn(
              "size-3 shrink-0 text-sidebar-muted-foreground/70 @max-[12rem]/checkout:hidden",
              expanded && "rotate-90",
            )}
          />
          {props.showMachine ? (
            <span className="min-w-0 shrink-[999] truncate text-xs text-sidebar-muted-foreground @max-[12rem]/checkout:hidden">
              {project.environmentLabel ?? folder}
            </span>
          ) : null}
          {warning ? (
            <span className="ms-auto flex min-w-0 shrink-[999] items-center text-warning-foreground @max-[12rem]/checkout:shrink-0">
              <TriangleAlertIcon
                aria-hidden
                className="hidden size-3.5 shrink-0 @max-[12rem]/checkout:block"
              />
              <span className="max-w-20 truncate text-2xs @max-[12rem]/checkout:sr-only">
                {warning}
              </span>
            </span>
          ) : null}
          {/* The New thread button takes this place on hover or focus, and the name gives way to it. */}
          <span
            className={cn(
              "flex shrink-0 items-center gap-1.5",
              !warning && "ms-auto",
              showNewThread &&
                "pointer-fine:group-hover/checkout:hidden pointer-fine:group-has-[[data-sidebar-action-for]:focus]/checkout:hidden",
            )}
          >
            {!warning && (needsYou > 0 || working) ? (
              <ProjectsLayoutStatusDot
                dot={needsYou > 0 ? "attention" : "working"}
                label={needsYou > 0 ? gt("Needs your attention") : gt("Working")}
              />
            ) : null}
            <span
              aria-label={threadCount}
              className="text-xs tabular-nums text-sidebar-muted-foreground @max-[12rem]/checkout:sr-only"
            >
              {count}
            </span>
          </span>
        </TooltipTrigger>
        <TooltipPopup side="right">
          <div>{name}</div>
          <div>{project.environmentLabel}</div>
          <div className="max-w-80 break-all">{path}</div>
          <div>{warning ?? threadCount}</div>
        </TooltipPopup>
      </Tooltip>
      {showNewThread ? (
        <span className="absolute inset-y-0 right-1 flex items-center opacity-0 focus-within:opacity-100 group-hover/checkout:opacity-100 pointer-coarse:opacity-100">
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
