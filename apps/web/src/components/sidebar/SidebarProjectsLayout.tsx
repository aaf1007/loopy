import { useAtomValue } from "@effect/atom-react";
import { threadFamilyRead } from "@t3tools/client-runtime/state/threads";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  isProviderNativeSubagentThread,
  type ScopedThreadRef,
  type ThreadId,
  type ContextMenuSource,
} from "@t3tools/contracts";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { T, useGT, Var } from "gt-react";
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
  return (
    <li
      ref={setNodeRef}
      style={style}
      data-testid="sidebar-project-folder"
      data-project-group-key={group.projectKey}
      className="group/project-folder relative mt-1 list-none first:mt-0"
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
          "flex h-8 w-full cursor-pointer items-center gap-2 rounded-(--control-radius) px-(--sidebar-row-content-inset) text-left outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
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
          <span className="min-w-0 shrink truncate text-xs text-sidebar-muted-foreground">
            {machineLabel}
          </span>
        ) : null}
        {/* Keeps the chevron clear of the New thread button on long names. */}
        <span className="min-w-4 flex-1" />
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
            <SquarePenIcon aria-hidden />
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
  onOpenBeside: (parent: ScopedThreadRef, id: ThreadId) => void;
}) {
  const gt = useGT();
  const { parent, summary, activeKey } = props;
  const parentRef = scopeThreadRef(parent.environmentId, parent.id);
  const key = scopedThreadKey(parentRef);
  const groupKey = "agents:" + key;
  const children = summary?.children ?? [];
  const selected = children.some(
    (child) => scopedThreadKey(scopeThreadRef(child.environmentId, child.id)) === activeKey,
  )
    ? activeKey
    : null;
  const [expanded, setExpanded] = useState(selected !== null);
  const [lastSelected, setLastSelected] = useState(selected);
  if (lastSelected !== selected) {
    setLastSelected(selected);
    if (selected !== null) setExpanded(true);
  }
  const retainFamily = expanded || selected !== null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep the selected child's shell mounted across collapse so it doesn't disappear and reveal itself again
  useEffect(() => {
    if (retainFamily) return threadFamilies.mount(appAtomRegistry, parent.environmentId, parent.id);
  }, [retainFamily, parent.environmentId, parent.id]);
  const count = parent.source.subagentThreadCount ?? 0;
  const parts = [
    summary?.needsYou
      ? gt("{count, plural, one {{count} needs you} other {{count} need you}}", {
          count: summary.needsYou,
        })
      : null,
    summary?.working ? gt("{count} working", { count: summary.working }) : null,
    summary?.failed ? gt("{count} failed", { count: summary.failed }) : null,
    summary?.stopped ? gt("{count} stopped", { count: summary.stopped }) : null,
    count > children.length
      ? gt("{count, plural, one {{count} agent} other {{count} agents}}", { count })
      : summary?.done
        ? gt("{count} done", { count: summary.done })
        : null,
  ].filter(Boolean);
  const label = parts.join(" · ");
  return (
    <div
      className="@container ms-2.5 mb-0.5 border-s border-sidebar-border ps-1"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        data-sidebar-row={groupKey}
        data-sidebar-parent={key}
        aria-expanded={expanded}
        aria-current={selected && !expanded ? "page" : undefined}
        onClick={() => setExpanded(!expanded)}
        className="flex h-5 w-full cursor-pointer items-center gap-1 rounded-sm px-1 text-xs text-sidebar-muted-foreground outline-none hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <ChevronRightIcon className={cn("size-3 shrink-0", expanded && "rotate-90")} />
        <span
          className={cn(
            "truncate",
            summary?.needsYou && "text-warning-foreground",
            selected && !expanded && "font-medium text-sidebar-foreground",
          )}
        >
          {label}
        </span>
      </button>
      {expanded && (
        <>
          {children.map((child) => {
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
            const Icon = {
              preparing: ClockIcon,
              working: CircleIcon,
              needsYou: CircleHelpIcon,
              done: CheckIcon,
              stopped: SquareIcon,
              failed: CircleAlertIcon,
            }[state];
            const readOnly = isProviderNativeSubagentThread(child.source);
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
              <div
                key={childKey}
                className={cn(
                  "group/agent relative flex min-h-7 items-center rounded-(--control-radius)",
                  childKey === activeKey
                    ? "bg-sidebar-row-active text-sidebar-foreground"
                    : "hover:bg-sidebar-row-hover",
                )}
              >
                <Tooltip>
                  <TooltipTrigger
                    render={<button type="button" />}
                    data-sidebar-row={childKey}
                    data-sidebar-parent={groupKey}
                    aria-current={childKey === activeKey ? "page" : undefined}
                    aria-label={description}
                    onClick={() => props.onOpen(ref)}
                    className="flex min-h-7 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 pe-6 text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <SidebarProviderStack
                      thread={child}
                      providerEntryByInstanceId={props.providerEntries}
                    />
                    <span className="flex min-w-0 flex-1 flex-col @[17rem]:flex-row @[17rem]:items-baseline @[17rem]:gap-2">
                      <span className="flex-1 truncate">{child.title}</span>
                      {child.branch && (
                        <span className="truncate font-mono text-2xs leading-3.5 text-sidebar-muted-foreground @[17rem]:max-w-[42%]">
                          {child.branch}
                        </span>
                      )}
                    </span>
                    {readOnly && (
                      <LockIcon className="size-3 shrink-0 text-sidebar-muted-foreground" />
                    )}
                    <Icon
                      aria-hidden
                      className={cn(
                        "absolute end-1.5 size-3 text-sidebar-muted-foreground pointer-fine:group-focus-within/agent:invisible pointer-fine:group-hover/agent:invisible pointer-coarse:static pointer-coarse:shrink-0",
                        state === "working" && "size-2 fill-current text-primary",
                        state === "needsYou" && "text-warning-foreground",
                        state === "failed" && "text-error-foreground",
                      )}
                    />
                  </TooltipTrigger>
                  <TooltipPopup side="right">{description}</TooltipPopup>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger
                    render={<button type="button" />}
                    aria-label={gt("Open beside this thread")}
                    data-sidebar-action-for={childKey}
                    className="absolute end-0 flex size-6 cursor-pointer items-center justify-center rounded-sm text-sidebar-muted-foreground hover:text-sidebar-foreground pointer-fine:opacity-0 pointer-fine:group-focus-within/agent:opacity-100 pointer-fine:group-hover/agent:opacity-100"
                    onClick={() => props.onOpenBeside(parentRef, child.id)}
                  >
                    <PanelRightIcon className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipPopup side="right">{gt("Open beside this thread")}</TooltipPopup>
                </Tooltip>
              </div>
            );
          })}
          {count > children.length && <FamilyReadStatus parent={parent} />}
        </>
      )}
    </div>
  );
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
