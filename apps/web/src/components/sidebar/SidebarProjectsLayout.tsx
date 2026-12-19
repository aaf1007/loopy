import { useAtomValue } from "@effect/atom-react";
import { threadFamilyRead } from "@t3tools/client-runtime/state/threads";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  isProviderNativeSubagentThread,
  type ScopedThreadRef,
  type ContextMenuSource,
} from "@t3tools/contracts";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { T, useGT, Var } from "gt-react";
import {
  ChevronRightIcon,
  GitBranchIcon,
  ListIcon,
  PlusIcon,
  SquareKanbanIcon,
  SquarePenIcon,
} from "lucide-react";
import {
  useEffect,
  memo,
  useRef,
  useState,
  type ComponentProps,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

import { SidebarAgentRow, SidebarAgentToggle } from "./SidebarAgentRow";
import { cn } from "~/lib/utils";
import { contextMenuSourceOf } from "../../contextMenuSource";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { threadFamilies } from "../../state/threads";
import { useUiStateStore } from "../../uiStateStore";
import { ProjectFavicon } from "../ProjectFavicon";
import { animateSidebarLayoutChanges, resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  countThreadsNeedingYou,
  moveProjectKey,
  projectsLayoutMarkerId,
  remoteOnlyMachineLabel,
  subagentSettleAction,
  subagentState,
  type SubagentSummary,
} from "./projectsLayout.logic";
import {
  SidebarProviderStack,
  type SidebarProviderEntry,
  SIDEBAR_SORTABLE_DRAG_DISABLED,
} from "./SidebarThreadRow";

export const PROJECTS_HEADING_ID = projectsLayoutMarkerId("projects");
export const THREADS_HEADING_ID = projectsLayoutMarkerId("threads");

/** The small-caps label of a Projects layout section: Pinned, Projects, Threads, Snoozed, Settled. */
export const PROJECTS_LAYOUT_LABEL_CLASS_NAME =
  "text-2xs font-semibold tracking-wider uppercase text-sidebar-muted-foreground";

/** The project's sidebar tree row; its thread rows name it as their parent. */
export function sidebarFolderRowId(projectKey: string) {
  return `folder:${projectKey}`;
}

export function projectGroupMarkerId(projectKey: string) {
  return projectsLayoutMarkerId(`project:${projectKey}`);
}

/** Rows that are not dragged still shift while a thread is, so they join the sortable list. */
function useListedMarker(id: string) {
  const { setNodeRef, transform, transition } = useSortable({
    id,
    disabled: SIDEBAR_SORTABLE_DRAG_DISABLED,
    animateLayoutChanges: animateSidebarLayoutChanges,
  });
  return {
    setNodeRef,
    style: { transform: CSS.Translate.toString(transform), transition },
  };
}

export function ProjectsHeadingIconButton({
  label,
  children,
  ...rest
}: { label: string; children?: ReactNode } & Omit<
  ComponentProps<typeof Button>,
  "children" | "className" | "aria-label" | "size" | "variant"
>) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={label}
            {...rest}
            // The filter's active dot is positioned inside the button.
            className="relative"
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipPopup side="top">{label}</TooltipPopup>
    </Tooltip>
  );
}

/** The "Projects" heading; its filter and Add project buttons show on hover. */
export function SidebarProjectsHeading(props: {
  filter: ReactNode;
  /** Keeps the filter shown while it hides projects. */
  filterActive: boolean;
  onAddProject: () => void;
}) {
  const gt = useGT();
  const { setNodeRef, style } = useListedMarker(PROJECTS_HEADING_ID);
  return (
    <li
      ref={setNodeRef}
      style={style}
      data-testid="sidebar-projects-heading"
      className="group/projects-heading mt-2 flex h-7 list-none items-center gap-1 ps-(--sidebar-row-content-inset) pe-1 first:mt-0"
    >
      <span className={cn("min-w-0 flex-1 truncate", PROJECTS_LAYOUT_LABEL_CLASS_NAME)}>
        <T context="sidebar heading">Projects</T>
      </span>
      <span
        data-tour-project-actions=""
        className={cn(
          "flex items-center opacity-0 group-hover/projects-heading:opacity-100 focus-within:opacity-100 has-data-popup-open:opacity-100 pointer-coarse:opacity-100",
          props.filterActive && "opacity-100",
        )}
      >
        {props.filter}
        <ProjectsHeadingIconButton
          label={gt("Add project")}
          data-tour="add-project"
          onClick={props.onAddProject}
        >
          <PlusIcon aria-hidden />
        </ProjectsHeadingIconButton>
      </span>
    </li>
  );
}

/** The "Threads" heading over threads with no project; its button starts one. */
export function SidebarThreadsHeading(props: { onNewThread: (() => void) | null }) {
  const gt = useGT();
  const { setNodeRef, style } = useListedMarker(THREADS_HEADING_ID);
  return (
    <li
      ref={setNodeRef}
      style={style}
      data-testid="sidebar-threads-heading"
      className="mt-2 flex h-7 list-none items-center gap-1 ps-(--sidebar-row-content-inset) pe-1"
    >
      <span className={cn("min-w-0 flex-1 truncate", PROJECTS_LAYOUT_LABEL_CLASS_NAME)}>
        <T context="sidebar heading">Threads</T>
      </span>
      {props.onNewThread ? (
        <ProjectsHeadingIconButton
          label={gt("New thread without a project")}
          onClick={props.onNewThread}
        >
          <SquarePenIcon aria-hidden />
        </ProjectsHeadingIconButton>
      ) : null}
    </li>
  );
}

/**
 * A project in the Projects layout: its name, the machine it is on when that is not this
 * one, and while closed a count of threads that need you. Dragging it reorders projects.
 */
export const SidebarProjectGroupHeader = memo(function SidebarProjectGroupHeader(props: {
  group: SidebarProjectSnapshot;
  primaryBranch?: string | null | undefined;
  worktrees?: boolean | undefined;
  onChangeView?: ((group: SidebarProjectSnapshot, enabled: boolean) => void) | undefined;
  collapsed: boolean;
  hiddenThreads: readonly EnvironmentThreadShell[];
  lifted: boolean;
  onToggle: (group: SidebarProjectSnapshot) => void;
  onNewThread: (group: SidebarProjectSnapshot) => void;
  onOpenWork: (group: SidebarProjectSnapshot) => void;
  onDragStart: (group: SidebarProjectSnapshot, event: ReactPointerEvent) => void;
  /** True once when the click ends a project drag, which must not also toggle it. */
  consumeDragClick: () => boolean;
  onContextMenu: (
    group: SidebarProjectSnapshot,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
}) {
  const gt = useGT();
  const { group, collapsed, hiddenThreads } = props;
  const rowId = sidebarFolderRowId(group.projectKey);
  const { setNodeRef, style } = useListedMarker(projectGroupMarkerId(group.projectKey));
  const localLastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);
  const needsYou = collapsed
    ? countThreadsNeedingYou(
        hiddenThreads.map((thread) => ({
          ...thread,
          lastVisitedAt: resolveThreadLastVisitedAt(
            thread.lastVisitedAt,
            localLastVisitedAtById[
              scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))
            ],
          ),
        })),
      )
    : 0;
  const machineLabel = remoteOnlyMachineLabel(group);
  const viewLabel = props.worktrees ? gt("Show flat thread list") : gt("Group threads by worktree");
  return (
    <li
      ref={setNodeRef}
      style={style}
      data-testid="sidebar-project-folder"
      data-project-group-key={group.projectKey}
      className="group/project-folder @container/project-folder relative mt-1 list-none first:mt-0"
    >
      <button
        type="button"
        data-sidebar-row={rowId}
        aria-expanded={!collapsed}
        onPointerDown={(event) => props.onDragStart(group, event)}
        onClick={() => {
          if (props.consumeDragClick()) return;
          props.onToggle(group);
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          props.onContextMenu(
            group,
            { x: event.clientX, y: event.clientY },
            contextMenuSourceOf(event),
          );
        }}
        className={cn(
          "flex h-8 w-full cursor-pointer items-center gap-2 rounded-(--control-radius) px-(--sidebar-row-content-inset) text-left outline-none hover:bg-sidebar-row-hover @max-[12rem]/project-folder:gap-1.5 @max-[12rem]/project-folder:group-hover/project-folder:pe-19 @max-[12rem]/project-folder:group-has-[[data-sidebar-action-for]:focus]/project-folder:pe-19 @max-[12rem]/project-folder:pointer-coarse:pe-19 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          props.lifted && "bg-sidebar-row-selected ring-1 ring-inset ring-sidebar-border",
        )}
      >
        <ProjectFavicon project={group} className="size-4 shrink-0" />
        <span className="min-w-0 truncate text-sm font-medium text-sidebar-foreground">
          {group.displayName}
        </span>
        <ChevronRightIcon
          aria-hidden
          className={cn(
            "size-3 shrink-0 text-sidebar-muted-foreground/70 transition-transform",
            !collapsed && "rotate-90",
          )}
        />
        {machineLabel ? (
          <span className="min-w-0 shrink-[999] truncate text-xs text-sidebar-muted-foreground @max-[12rem]/project-folder:sr-only">
            {machineLabel}
          </span>
        ) : null}
        {props.primaryBranch ? (
          <span className="min-w-0 max-w-28 shrink-[999] truncate text-xs text-sidebar-muted-foreground @max-[12rem]/project-folder:sr-only pointer-fine:group-hover/project-folder:invisible pointer-fine:group-has-[[data-sidebar-action-for]:focus]/project-folder:invisible">
            {props.primaryBranch}
          </span>
        ) : null}
        {/* Keeps the chevron clear of the New thread button on long names. */}
        <span className="min-w-4 flex-1 @max-[12rem]/project-folder:min-w-0" />
        {needsYou > 0 ? (
          <span className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-warning/15 px-1 text-2xs font-medium tabular-nums text-warning-foreground pointer-fine:group-hover/project-folder:invisible pointer-fine:group-has-[[data-sidebar-action-for]:focus]/project-folder:invisible pointer-coarse:me-13">
            {needsYou}{" "}
            <span className="sr-only">
              {gt("{count, plural, one {thread needs you} other {threads need you}}", {
                count: needsYou,
              })}
            </span>
          </span>
        ) : null}
      </button>
      {/* Sits over the count, which hides on hover or focus; touch screens move the count left of it. */}
      <span className="absolute inset-y-0 right-1 flex items-center opacity-0 focus-within:opacity-100 group-hover/project-folder:opacity-100 pointer-coarse:opacity-100">
        {props.worktrees !== undefined ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  data-sidebar-action-for={rowId}
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={viewLabel}
                  aria-pressed={props.worktrees}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={() => props.onChangeView?.(group, !props.worktrees)}
                />
              }
            >
              {props.worktrees ? <ListIcon aria-hidden /> : <GitBranchIcon aria-hidden />}
            </TooltipTrigger>
            <TooltipPopup>{viewLabel}</TooltipPopup>
          </Tooltip>
        ) : null}
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                data-sidebar-action-for={rowId}
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt("Open Work for {project}", { project: group.displayName })}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => props.onOpenWork(group)}
              />
            }
          >
            <SquareKanbanIcon aria-hidden />
          </TooltipTrigger>
          <TooltipPopup>
            <T>
              Open Work for <Var>{group.displayName}</Var>
            </T>
          </TooltipPopup>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                data-sidebar-action-for={rowId}
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt("New thread in {project}", { project: group.displayName })}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => props.onNewThread(group)}
              />
            }
          >
            {props.worktrees ? <PlusIcon aria-hidden /> : <SquarePenIcon aria-hidden />}
          </TooltipTrigger>
          <TooltipPopup>
            <T>
              New thread in <Var>{group.displayName}</Var>
            </T>
          </TooltipPopup>
        </Tooltip>
      </span>
    </li>
  );
});

export function SidebarSubagentSummary(props: {
  parent: EnvironmentThreadShell;
  summary: SubagentSummary | undefined;
  activeKey: string | null;
  providerEntries: ReadonlyMap<string, SidebarProviderEntry>;
  onOpen: (ref: ScopedThreadRef) => void;
  settlementSupported: boolean;
  onSettle: (ref: ScopedThreadRef) => void;
  onUnsettle: (ref: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const { parent, summary, activeKey } = props;
  const parentRef = scopeThreadRef(parent.environmentId, parent.id);
  const key = scopedThreadKey(parentRef);
  const groupKey = "agents:" + key;
  const settledGroupKey = "agents-settled:" + key;
  const doneGroupKey = "agents-done:" + key;
  const children = summary?.children ?? [];
  const settled = summary?.settled ?? [];
  const isDone = (child: EnvironmentThreadShell) => subagentState(child) === "done";
  const live = children.filter((child) => !isDone(child));
  const done = children.filter(isDone);
  // Done agents fold under their own line only while a live agent is there to set apart.
  const foldsDone = live.length > 0 && done.length > 0;
  const isActive = (child: EnvironmentThreadShell) =>
    scopedThreadKey(scopeThreadRef(child.environmentId, child.id)) === activeKey;
  const settledSelected = settled.some(isActive) ? activeKey : null;
  const doneSelected = foldsDone && done.some(isActive) ? activeKey : null;
  const selected = settledSelected ?? (children.some(isActive) ? activeKey : null);
  const [expanded, setExpanded] = useOpenedBySelection(selected);
  const [settledExpanded, setSettledExpanded] = useOpenedBySelection(settledSelected);
  const [doneExpanded, setDoneExpanded] = useOpenedBySelection(doneSelected);
  const retainFamily = expanded || selected !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the selected child's shell mounted across collapse so it doesn't disappear and reveal itself again
  useEffect(() => {
    if (retainFamily) return threadFamilies.mount(appAtomRegistry, parent.environmentId, parent.id);
  }, [retainFamily, parent.environmentId, parent.id]);
  const count = parent.source.subagentThreadCount ?? 0;
  const unloaded = count > children.length + settled.length;
  // With no active agent left to set them apart from, the group line is the settled line.
  const allSettled = !unloaded && children.length === 0;
  const [lastUnloaded, setLastUnloaded] = useState(unloaded);
  if (lastUnloaded !== unloaded) {
    setLastUnloaded(unloaded);
    // Agents load on the first expand; keep the group open when they all turn out settled.
    if (allSettled && expanded) setSettledExpanded(true);
  }
  const groupExpanded = allSettled ? settledExpanded : expanded;
  const settledLabel = gt("{count} settled", { count: settled.length });
  const parts = [
    summary?.needsYou
      ? gt("{count, plural, one {{count} needs you} other {{count} need you}}", {
          count: summary.needsYou,
        })
      : null,
    summary?.working ? gt("{count} working", { count: summary.working }) : null,
    summary?.failed ? gt("{count} failed", { count: summary.failed }) : null,
    summary?.stopped ? gt("{count} stopped", { count: summary.stopped }) : null,
    unloaded
      ? gt("{count, plural, one {{count} agent} other {{count} agents}}", { count })
      : summary?.done
        ? gt("{count} done", { count: summary.done })
        : null,
    !unloaded && settled.length > 0 ? settledLabel : null,
  ].filter(Boolean);
  const label = parts.join(" · ");
  const settleable = props.settlementSupported
    ? done.filter((child) => subagentSettleAction(child) === "settle")
    : [];
  const settleDone =
    settleable.length === 0
      ? undefined
      : {
          label: gt(
            "{count, plural, one {Settle {count} done agent} other {Settle {count} done agents}}",
            { count: settleable.length },
          ),
          onSelect: () => {
            for (const child of settleable) {
              props.onSettle(scopeThreadRef(child.environmentId, child.id));
            }
          },
        };
  const renderAgent = (child: EnvironmentThreadShell, rowGroupKey: string) => {
    const ref = scopeThreadRef(child.environmentId, child.id);
    const childKey = scopedThreadKey(ref);
    const state = subagentState(child);
    const status = {
      preparing: gt("Preparing"),
      working: gt("Working"),
      needsYou: gt("Needs input"),
      done: gt("Done"),
      stopped: gt("Stopped"),
      failed: gt("Failed"),
    }[state];
    const readOnly = isProviderNativeSubagentThread(child.source);
    const settle = props.settlementSupported ? subagentSettleAction(child) : null;
    const description = [
      child.title,
      child.modelSelection.model,
      child.branch,
      status,
      readOnly ? gt("View only") : null,
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      <SidebarAgentRow
        key={childKey}
        childKey={childKey}
        groupKey={rowGroupKey}
        active={childKey === activeKey}
        title={child.title}
        branch={child.branch}
        state={state}
        description={description}
        readOnly={readOnly}
        onOpen={() => props.onOpen(ref)}
        settleAction={
          settle === null
            ? undefined
            : {
                settled: settle === "unsettle",
                onSelect: () =>
                  settle === "unsettle" ? props.onUnsettle(ref) : props.onSettle(ref),
              }
        }
        provider={
          <SidebarProviderStack thread={child} providerEntryByInstanceId={props.providerEntries} />
        }
      />
    );
  };
  return (
    <div
      className="@container ms-2.5 mb-0.5 border-s border-sidebar-border ps-1"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <SidebarAgentToggle
        groupKey={groupKey}
        parentKey={key}
        expanded={groupExpanded}
        selected={selected !== null}
        needsYou={Boolean(summary?.needsYou)}
        label={label}
        action={!unloaded && live.length === 0 ? settleDone : undefined}
        onToggle={() => {
          setExpanded(!groupExpanded);
          if (allSettled) setSettledExpanded(!groupExpanded);
          // Reopening the group shows only live agents again, unless the open thread is done.
          if (groupExpanded && doneSelected === null) setDoneExpanded(false);
        }}
      />
      {groupExpanded && (
        <>
          {foldsDone ? (
            <>
              {live.map((child) => renderAgent(child, groupKey))}
              <SidebarAgentToggle
                groupKey={doneGroupKey}
                parentKey={groupKey}
                expanded={doneExpanded}
                selected={doneSelected !== null}
                label={gt("{count} done", { count: done.length })}
                action={settleDone}
                onToggle={() => setDoneExpanded(!doneExpanded)}
              />
              {doneExpanded && done.map((child) => renderAgent(child, doneGroupKey))}
            </>
          ) : (
            children.map((child) => renderAgent(child, groupKey))
          )}
          {settled.length > 0 && !allSettled && (
            <SidebarAgentToggle
              groupKey={settledGroupKey}
              parentKey={groupKey}
              expanded={settledExpanded}
              selected={settledSelected !== null}
              label={settledLabel}
              onToggle={() => setSettledExpanded(!settledExpanded)}
            />
          )}
          {settledExpanded &&
            settled.map((child) => renderAgent(child, allSettled ? groupKey : settledGroupKey))}
          {unloaded && <FamilyReadStatus parent={parent} />}
        </>
      )}
    </div>
  );
}

/** Whether a disclosure is open; it opens itself when the open conversation moves inside it. */
function useOpenedBySelection(selected: string | null) {
  const [expanded, setExpanded] = useState(selected !== null);
  const [lastSelected, setLastSelected] = useState(selected);
  if (lastSelected !== selected) {
    setLastSelected(selected);
    if (selected !== null) setExpanded(true);
  }
  return [expanded, setExpanded] as const;
}

function FamilyReadStatus({ parent }: { parent: EnvironmentThreadShell }) {
  const gt = useGT();
  const result = useAtomValue(threadFamilies.familyAtom(parent.environmentId, parent.id));
  const status = threadFamilyRead(result);
  if (status === "settled") return null;
  return status === "failed" ? (
    <button
      type="button"
      className="px-2 text-xs text-error-foreground"
      onClick={() => threadFamilies.refresh(appAtomRegistry, parent.environmentId, parent.id)}
    >
      {gt("Retry")}
    </button>
  ) : (
    <span className="px-2 text-xs text-sidebar-muted-foreground">{gt("Loading…")}</span>
  );
}

const PROJECT_DRAG_THRESHOLD_PX = 4;

/**
 * Pointer dragging of project headers. Once a drag starts every project folds to one line;
 * the preview order follows the pointer and `onDrop` gets the order before and after.
 */
export function useProjectGroupDrag(
  onDrop: (before: readonly string[], after: readonly string[], dragged: string) => void,
) {
  const [drag, setDrag] = useState<{ key: string; order: readonly string[] } | null>(null);
  const dragClickRef = useRef(false);
  const start = (key: string, before: readonly string[], event: ReactPointerEvent) => {
    if (event.button !== 0 || event.pointerType === "touch") return;
    const list = event.currentTarget.closest("ul");
    if (list === null) return;
    const origin = { x: event.clientX, y: event.clientY };
    let current: { key: string; order: readonly string[] } | null = null;
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", escape, true);
    };
    const move = (moveEvent: PointerEvent) => {
      if (current === null) {
        if (
          Math.hypot(moveEvent.clientX - origin.x, moveEvent.clientY - origin.y) <
          PROJECT_DRAG_THRESHOLD_PX
        ) {
          return;
        }
        current = { key, order: before };
        setDrag(current);
        return;
      }
      const others = [...list.querySelectorAll<HTMLElement>("[data-project-group-key]")].filter(
        (header) => header.dataset.projectGroupKey !== key,
      );
      const index = others.findIndex((header) => {
        const rect = header.getBoundingClientRect();
        return moveEvent.clientY < rect.top + rect.height / 2;
      });
      const order = moveProjectKey(current.order, key, index === -1 ? others.length : index);
      if (order !== current.order) {
        current = { key, order };
        setDrag(current);
      }
    };
    const end = () => {
      stop();
      if (current === null) return;
      dragClickRef.current = true;
      // A drag that ends off the header fires no click to consume the flag.
      requestAnimationFrame(() => {
        dragClickRef.current = false;
      });
      onDrop(before, current.order, key);
      setDrag(null);
    };
    const cancel = () => {
      stop();
      setDrag(null);
    };
    const escape = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key !== "Escape" || current === null) return;
      keyEvent.preventDefault();
      keyEvent.stopPropagation();
      cancel();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", escape, true);
  };
  return {
    drag,
    start,
    consumeDragClick: () => {
      const consumed = dragClickRef.current;
      dragClickRef.current = false;
      return consumed;
    },
  };
}
