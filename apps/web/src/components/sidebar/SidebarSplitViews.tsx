import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ContextMenuSource, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  EllipsisIcon,
  MessageCircleQuestionIcon,
  PanelsTopLeftIcon,
  ShieldQuestionIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { useHomeBot } from "../bots/useBots";
import { useMediaQuery } from "../../hooks/useMediaQuery";

import { contextMenuSourceOf, openContextMenuFromKeyboard } from "../../contextMenuSource";
import { cn } from "../../lib/utils";
import type { ThreadRouteTarget } from "../../threadRoutes";
import { useUiStateStore } from "../../uiStateStore";
import { resolveSidebarRowActivity } from "../Sidebar.logic";
import {
  dissolveGroup,
  focusedPane,
  movePane,
  removePane,
  updateGroup,
  useSplitViews,
  type SplitView,
} from "../chat/splitViews";
import {
  canFitThreadPanes,
  paneTargetKey,
  positionThreadPanes,
  threadPanes,
  type ThreadPane,
} from "../chat/threadLayout";
import { Tooltip, TooltipTrigger, TooltipPopup } from "../ui/tooltip";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import {
  resolveRunCompletion,
  type CheckoutRuns,
} from "@t3tools/client-runtime/state/checkout-runs";
import { useCheckoutRuns } from "./checkoutRuns";

interface Props {
  threads: readonly EnvironmentThreadShell[];
  onSelect: (target: ThreadRouteTarget) => void;
  onContextMenu: (
    ref: ScopedThreadRef,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
}

const previewCount = 4;

function activity(
  thread: EnvironmentThreadShell | undefined,
  localLastVisitedAt: string | undefined,
  checkoutRuns: CheckoutRuns,
): keyof typeof signals | null {
  if (!thread) return null;
  const { status, isUnread } = resolveSidebarRowActivity(thread, {
    localLastVisitedAt,
    wokeAt: null,
  });
  switch (status) {
    case "working":
    case "preparing":
    case "waiting":
      return "working";
    case "request":
    case "input":
      return "input";
    case "approval":
      return "approval";
    case "limited":
    case "failed":
      return "failed";
  }
  if (!isUnread) return null;
  const completion = resolveRunCompletion(thread, checkoutRuns);
  return completion === "done" || completion === "working" || completion === "failed"
    ? completion
    : null;
}
const signals = {
  working: { Icon: CircleDashedIcon, color: "text-info-foreground" },
  input: { Icon: MessageCircleQuestionIcon, color: "text-warning-foreground" },
  approval: { Icon: ShieldQuestionIcon, color: "text-warning-foreground" },
  failed: { Icon: CircleAlertIcon, color: "text-error-foreground" },
  done: { Icon: CircleCheckIcon, color: "text-success-foreground" },
};

function revealPane(node: HTMLButtonElement | null) {
  node?.scrollIntoView({ block: "nearest" });
}

function PaneMarker({
  group,
  pane,
  index,
  count,
}: {
  group: SplitView;
  pane: ThreadPane;
  index: number;
  count: number;
}) {
  if (count > previewCount)
    return (
      <span
        aria-hidden
        className="grid size-4.5 shrink-0 place-items-center rounded bg-foreground/6 text-2xs font-medium tabular-nums ring-1 ring-inset ring-foreground/10"
      >
        {index + 1}
      </span>
    );
  const { panes } = positionThreadPanes(group.layout, { width: 2000, height: 1600 });
  return (
    <svg aria-hidden className="h-4 w-4.5 shrink-0" viewBox="0 0 20 16" fill="currentColor">
      {panes.map(({ pane: other, bounds }) => (
        <rect
          key={other.id}
          x={bounds.left / 100 + 0.7}
          y={bounds.top / 100 + 0.7}
          width={bounds.width / 100 - 1.4}
          height={bounds.height / 100 - 1.4}
          rx="1.1"
          opacity={other.id === pane.id ? 1 : 0.24}
        />
      ))}
    </svg>
  );
}

function workspaceSize() {
  return (
    document.querySelector("[data-thread-workspace]")?.getBoundingClientRect() ?? {
      width: window.innerWidth,
      height: window.innerHeight,
    }
  );
}

function HomePaneTitle({
  thread,
  children,
}: {
  thread: EnvironmentThreadShell;
  children: (name: string) => ReactNode;
}) {
  const gt = useGT();
  const home = useHomeBot(thread.environmentId, thread.bot);
  return children(home?.name ?? gt("Bot Home"));
}

export function SidebarSplitViews(props: Props) {
  const current = useSplitViews((s) => s.current);
  return <SplitViewList key={current} {...props} current={current} />;
}

function SplitViewList({
  threads,
  onSelect,
  onContextMenu,
  current,
}: Props & { current: number | null }) {
  const gt = useGT();
  const groups = useSplitViews((s) => s.groups);
  const visits = useUiStateStore((s) => s.threadLastVisitedAtById);
  const checkoutRuns = useCheckoutRuns(groups.length > 0);
  const wide = useMediaQuery("lg");
  const maximized = useSplitViews((s) => s.maximized);
  const [folded, setFolded] = useState<boolean | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [bounds, setBounds] = useState<ReturnType<typeof workspaceSize> | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const byKey = new Map(
    threads.map((t) => [scopedThreadKey(scopeThreadRef(t.environmentId, t.id)), t]),
  );
  const groupName = (g: SplitView) => g.name || gt("Split view {number}", { number: g.id });
  const labels = {
    working: gt("Working", { $context: "thread status" }),
    approval: gt("Approval", { $context: "thread status: needs approval" }),
    input: gt("Input", { $context: "thread status: needs user input" }),
    failed: gt("Failed", { $context: "thread status" }),
    done: gt("Done", { $context: "thread status" }),
  };
  const open = (target: ThreadRouteTarget) => {
    setFolded(false);
    onSelect(target);
  };
  const takeOut = (group: SplitView, pane: ThreadPane, destination?: SplitView) => {
    const state = useSplitViews.getState();
    const next = destination
      ? movePane(state, group, pane, destination, workspaceSize())
      : removePane(state, group, pane.id);
    if (next === state) return;
    useSplitViews.setState(next);
    if (state.current === group.id && pane.id === group.activeId) {
      const sibling = threadPanes(group.layout).find((item) => item.id !== pane.id);
      if (sibling) open(sibling.target);
    }
  };
  return (
    <div
      className="mt-1 flex max-h-[min(42dvh,22rem)] flex-col gap-1.5 overflow-y-auto overscroll-contain pb-1 [scrollbar-width:thin]"
      data-split-views=""
    >
      {groups.map((group) => {
        const name = groupName(group);
        const active = current === group.id;
        const entries = threadPanes(group.layout).map((pane, index) => {
          const key = paneTargetKey(pane.target);
          const thread = byKey.get(key);
          const title =
            pane.target.kind === "draft"
              ? gt("Unsent draft")
              : thread?.bot?.home
                ? gt("Bot Home")
                : thread?.title || gt("Unavailable thread");
          return { pane, index, key, title, status: activity(thread, visits[key], checkoutRuns) };
        });
        const home =
          active && !group.name && wide && !maximized && entries.length === 2
            ? entries.find((entry) => byKey.get(entry.key)?.bot?.home)
            : undefined;
        const pairHome = home && byKey.get(home.key);
        const companion = home && entries.find((entry) => entry !== home);
        const isOpen = active && !(folded ?? !!pairHome);
        const compact = !isOpen && !!pairHome && !!companion;
        const focus = entries.find((entry) => entry.pane.id === group.activeId)!;
        const all = active && expanded;
        const offset =
          all || focus.index < previewCount
            ? 0
            : Math.min(focus.index - 1, entries.length - previewCount);
        const shown = all ? entries : entries.slice(offset, offset + previewCount);
        const needs = entries.filter(
          (entry) =>
            entry.status === "approval" || entry.status === "input" || entry.status === "failed",
        );
        const running = entries.filter((entry) => entry.status === "working");
        const urgent = needs.find((entry) => !shown.includes(entry)) ?? needs[0];
        const rename = (value: string) => {
          if (value.trim()) updateGroup({ ...group, name: value.trim() });
          setEditing(null);
        };
        return (
          <section
            key={group.id}
            data-split-view={group.id}
            aria-label={name}
            className={
              compact
                ? "shrink-0 rounded-lg bg-sidebar-row-active px-1"
                : "shrink-0 rounded-xl border border-sidebar-border bg-sidebar-row-hover/50 p-1"
            }
          >
            <div className="flex h-7 items-center gap-1 ps-1">
              {editing === group.id ? (
                <input
                  autoFocus
                  aria-label={gt("Rename split view")}
                  defaultValue={name}
                  maxLength={80}
                  className="min-w-0 flex-1 rounded bg-card px-1 text-sm text-foreground outline-none ring-1 ring-ring"
                  onFocus={(e) => e.currentTarget.select()}
                  onBlur={(e) => rename(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.nativeEvent.isComposing) return;
                    if (e.key === "Enter") e.currentTarget.blur();
                    if (e.key === "Escape") {
                      e.currentTarget.value = "";
                      setEditing(null);
                    }
                  }}
                />
              ) : (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-sm text-sm font-semibold text-sidebar-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                        onClick={() => {
                          if (active) setFolded(isOpen);
                          else open(focusedPane(group).target);
                        }}
                      >
                        <PanelsTopLeftIcon
                          className={cn(
                            "size-4 shrink-0",
                            active && folded
                              ? "text-info-foreground"
                              : "text-sidebar-muted-foreground",
                          )}
                        />
                        <span className={cn("truncate", compact && "text-caption font-medium")}>
                          {compact ? (
                            <HomePaneTitle thread={pairHome}>
                              {(botName) => (
                                <>
                                  {botName} + {companion.title}
                                </>
                              )}
                            </HomePaneTitle>
                          ) : (
                            name
                          )}
                        </span>
                        {isOpen ? (
                          <ChevronDownIcon className="size-3 shrink-0 text-sidebar-muted-foreground" />
                        ) : (
                          <ChevronRightIcon className="size-3 shrink-0 text-sidebar-muted-foreground" />
                        )}
                        {!compact && (
                          <span className="text-xs font-normal text-sidebar-muted-foreground tabular-nums">
                            {entries.length}
                          </span>
                        )}
                      </button>
                    }
                  />
                  <TooltipPopup side="right">{name}</TooltipPopup>
                </Tooltip>
              )}
              {!isOpen && running[0] && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        aria-label={labels.working}
                        onClick={() => open(running[0]!.pane.target)}
                        className="flex h-6 cursor-pointer items-center gap-1 rounded-sm px-1 text-xs text-info-foreground hover:bg-sidebar-row-hover"
                      >
                        <CircleDashedIcon className="size-3.5" />
                        {running.length}
                      </button>
                    }
                  />
                  <TooltipPopup side="right">{labels.working}</TooltipPopup>
                </Tooltip>
              )}
              {urgent && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        aria-label={gt("Needs attention ({count})", { count: needs.length })}
                        onClick={() => open(urgent.pane.target)}
                        className="flex h-6 cursor-pointer items-center gap-1 rounded-md bg-warning-foreground/10 px-1 text-xs text-warning-foreground hover:bg-warning-foreground/15"
                      >
                        <CircleAlertIcon className="size-3.5" />
                        {needs.length}
                      </button>
                    }
                  />
                  <TooltipPopup side="right">{urgent.title}</TooltipPopup>
                </Tooltip>
              )}
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      variant="ghost-muted"
                      size="icon-xs"
                      aria-label={gt("Manage {name}", { name })}
                    />
                  }
                >
                  <EllipsisIcon />
                </MenuTrigger>
                <MenuPopup align="end">
                  <MenuItem onClick={() => setEditing(group.id)}>
                    {gt("Rename split view")}
                  </MenuItem>
                  <MenuItem
                    onClick={() => useSplitViews.setState((s) => dissolveGroup(s, group.id))}
                  >
                    {gt("Dissolve split view")}
                  </MenuItem>
                </MenuPopup>
              </Menu>
            </div>
            {isOpen && (
              <div className="mt-0.5 flex flex-col gap-px">
                {shown.map(({ pane, index, key, title: fallback, status }) => {
                  const selected = pane.id === group.activeId;
                  const signal = status ? signals[status] : null;
                  const renderPane = (title: string) => (
                    <div
                      key={pane.id}
                      className={cn(
                        "group/pane flex h-8 items-center rounded-lg pe-1",
                        selected
                          ? "bg-sidebar-row-active font-semibold text-sidebar-foreground"
                          : "text-sidebar-foreground/80 hover:bg-sidebar-row-hover",
                      )}
                    >
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <button
                              type="button"
                              data-sidebar-row={key}
                              aria-current={selected ? "page" : undefined}
                              aria-label={
                                status
                                  ? gt("{title}, {status}", { title, status: labels[status] })
                                  : title
                              }
                              ref={selected ? revealPane : undefined}
                              onKeyDown={openContextMenuFromKeyboard}
                              onContextMenu={(e) => {
                                if (pane.target.kind !== "server") return;
                                e.preventDefault();
                                onContextMenu(
                                  pane.target.threadRef,
                                  { x: e.clientX, y: e.clientY },
                                  contextMenuSourceOf(e),
                                );
                              }}
                              onClick={() => open(pane.target)}
                              className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg ps-2 text-start text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                            >
                              <span className={cn("shrink-0", selected && "text-info-foreground")}>
                                <PaneMarker
                                  group={group}
                                  pane={pane}
                                  index={index}
                                  count={entries.length}
                                />
                              </span>
                              <span className="truncate">{title}</span>
                              {signal && status && (
                                <span className={cn("ms-auto shrink-0", signal.color)}>
                                  <signal.Icon className="size-3.5" />
                                </span>
                              )}
                            </button>
                          }
                        />
                        <TooltipPopup side="right">
                          {status
                            ? gt("{title}, {status}", { title, status: labels[status] })
                            : title}
                        </TooltipPopup>
                      </Tooltip>
                      <div className="opacity-0 group-hover/pane:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100">
                        <Menu
                          onOpenChange={(open) => {
                            if (open) setBounds(workspaceSize());
                          }}
                        >
                          <MenuTrigger
                            render={
                              <Button
                                variant="ghost-muted"
                                size="icon-xs"
                                aria-label={gt("Pane options for {title}", { title })}
                              />
                            }
                          >
                            <EllipsisIcon />
                          </MenuTrigger>
                          <MenuPopup align="end">
                            {groups
                              .filter((g) => g.id !== group.id)
                              .map((g) => (
                                <MenuItem
                                  key={g.id}
                                  disabled={
                                    bounds !== null &&
                                    !canFitThreadPanes(threadPanes(g.layout).length + 1, bounds)
                                  }
                                  onClick={() => takeOut(group, pane, g)}
                                >
                                  {gt("Move to {name}", { name: groupName(g) })}
                                </MenuItem>
                              ))}
                            <MenuItem onClick={() => takeOut(group, pane)}>
                              {gt("Close chat pane")}
                            </MenuItem>
                          </MenuPopup>
                        </Menu>
                      </div>
                    </div>
                  );
                  const thread = byKey.get(key);
                  return thread?.bot?.home ? (
                    <HomePaneTitle key={pane.id} thread={thread}>
                      {renderPane}
                    </HomePaneTitle>
                  ) : (
                    renderPane(fallback)
                  );
                })}
                {entries.length > previewCount && (
                  <button
                    type="button"
                    className="flex h-7 cursor-pointer items-center gap-1 rounded-md px-2 text-xs text-sidebar-muted-foreground hover:text-sidebar-foreground"
                    onClick={() => setExpanded(!all)}
                  >
                    {all ? gt("Show fewer") : gt("Show all {count}", { count: entries.length })}
                  </button>
                )}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
