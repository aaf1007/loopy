import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { MaximizeIcon, MinimizeIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";

import { useComposerDraftStore } from "../composerDraftStore";
import { ComposerHandleContext, useComposerHandleContext } from "../composerHandleContext";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { observeResize } from "../lib/observeResize";
import { cn } from "../lib/utils";
import {
  buildThreadRouteParams,
  resolveActiveThreadRouteRef,
  type ThreadRouteTarget,
} from "../threadRoutes";
import {
  BackgroundThreadContext,
  HiddenThreadContext,
  TiledThreadContext,
} from "./chat/backgroundThread";
import { registerThreadPane } from "./chat/threadContextDrag";
import {
  dropIntoThreadPane,
  paneTargetKey,
  positionThreadPanes,
  resizeThreadSplit,
  threadPanes,
  updateThreadPane,
  type ThreadDropZone,
  type ThreadLayout,
  type ThreadPane,
} from "./chat/threadLayout";
import { ThreadSplitHandle } from "./chat/ThreadSplitHandle";
import { ThreadRouteView } from "./ThreadRouteView";
import { Button } from "./ui/button";
import { SidebarInset } from "./ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "./ui/tooltip";

interface Workspace {
  readonly layout: ThreadLayout;
  readonly activeId: number;
  readonly routeKey: string;
  readonly maximized: boolean;
}

export function ThreadWorkspace({
  target,
  background,
}: {
  target: ThreadRouteTarget;
  background: boolean;
}) {
  const navigate = useNavigate();
  const composer = useComposerHandleContext();
  const desktop = useMediaQuery("md");
  const nextId = useRef(0);
  const routeKey = paneTargetKey(target);
  const [workspace, setWorkspace] = useState<Workspace>(() => ({
    layout: { kind: "pane", id: 0, target },
    activeId: 0,
    routeKey,
    maximized: false,
  }));
  const { layout, activeId, maximized } = workspace;
  const split = layout.kind === "split";
  const [workspaceBounds, setWorkspaceBounds] = useState({ left: 0, top: 0, width: 0, height: 0 });
  const measureWorkspace = (node: HTMLElement) => {
    if (!split || !desktop) return;
    const measure = () => {
      const { left, top, width, height } = node.getBoundingClientRect();
      setWorkspaceBounds((previous) =>
        previous.width === width &&
        previous.height === height &&
        previous.left === left &&
        previous.top === top
          ? previous
          : { left, top, width, height },
      );
    };
    measure();
    return observeResize(node, measure);
  };
  const { panes, dividers, fits } = positionThreadPanes(layout, workspaceBounds);
  const showPaneControls = split && desktop && fits;
  const tiled = showPaneControls && !maximized;
  // A draft can finish its first send while another pane owns the URL. Keep the
  // draft mounted for the editor handoff, but match its sidebar thread immediately.
  const hasDraft =
    target.kind === "draft" || panes.some(({ pane }) => pane.target.kind === "draft");
  const drafts = useComposerDraftStore((state) =>
    hasDraft ? state.draftThreadsByThreadKey : null,
  );
  const redirects = useComposerDraftStore((state) =>
    hasDraft ? state.promotedDraftRedirects : null,
  );
  const resolveTarget = (value: ThreadRouteTarget): ThreadRouteTarget => {
    if (value.kind === "server") return value;
    const ref = resolveActiveThreadRouteRef(
      value,
      drafts?.[value.draftId] ?? null,
      redirects?.[value.draftId] ?? null,
    );
    return ref ? { kind: "server", threadRef: ref } : value;
  };
  const findPane = (key: string) =>
    panes.find(({ pane }) => paneTargetKey(resolveTarget(pane.target)) === key)?.pane;

  // The URL always names the active pane. Sidebar clicks and history either select a
  // visible thread or replace just that pane, including when a draft becomes a thread.
  if (workspace.routeKey !== routeKey) {
    const nextActiveId = findPane(paneTargetKey(resolveTarget(target)))?.id ?? activeId;
    setWorkspace({
      ...workspace,
      routeKey,
      activeId: nextActiveId,
      layout: updateThreadPane(layout, nextActiveId, (pane) => ({ ...pane, target })) ?? layout,
    });
  }

  const select = (requested: ThreadRouteTarget) => {
    const next = resolveTarget(requested);
    if (paneTargetKey(next) === routeKey) return;
    if (next.kind === "server") {
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(next.threadRef),
        replace: true,
        resetScroll: false,
      });
    } else {
      void navigate({
        to: "/draft/$draftId",
        params: { draftId: next.draftId },
        replace: true,
        resetScroll: false,
      });
    }
  };
  const drop = (pane: ThreadPane, ref: ScopedThreadRef, zone: ThreadDropZone) => {
    if (zone === "center" && pane.id === activeId) {
      select({ kind: "server", threadRef: ref });
      return;
    }
    const newId = ++nextId.current;
    setWorkspace((current) => ({
      ...current,
      layout: dropIntoThreadPane(current.layout, { paneId: pane.id, ref, zone, newId }),
    }));
  };
  const close = (pane: ThreadPane) => {
    const remaining = updateThreadPane(layout, pane.id, () => null);
    if (!remaining) return;
    const open = threadPanes(remaining);
    const next = open.find((other) => other.id === activeId) ?? open[0]!;
    setWorkspace({ ...workspace, layout: remaining, activeId: next.id, maximized: false });
    if (pane.id === activeId) select(next.target);
  };
  const resize = (id: number, ratio: number) => {
    setWorkspace((current) => ({
      ...current,
      layout: resizeThreadSplit(current.layout, id, ratio),
    }));
  };
  return (
    <SidebarInset
      ref={measureWorkspace}
      className="h-svh min-h-0 overflow-hidden overscroll-y-none md:h-dvh"
      inert={background}
    >
      {panes.map(({ pane, bounds }) => {
        const active = pane.id === activeId;
        const hidden = background || (!active && !tiled);
        const activate = () => {
          if (!active && !hidden) select(pane.target);
        };
        return (
          <div
            key={pane.id}
            ref={(node) => {
              if (!node || !desktop || (split && !tiled) || hidden) return;
              return registerThreadPane(node, {
                tiled,
                accepts: (ref) => !findPane(scopedThreadKey(ref)),
                drop: (ref, zone) => drop(pane, ref, zone),
              });
            }}
            data-thread-pane={paneTargetKey(resolveTarget(pane.target))}
            data-thread-pane-active={active}
            data-thread-tiled={tiled || undefined}
            className={cn(
              "absolute flex min-h-0 min-w-0 flex-col",
              tiled
                ? "@container/thread-pane [contain:layout_paint] [--workspace-topbar-height:44px]"
                : "inset-0",
              tiled &&
                (bounds.top > 0 || bounds.left > 0) &&
                "[--workspace-titlebar-content-left:1.25rem]",
              tiled &&
                (bounds.top > 0 || bounds.left + bounds.width < workspaceBounds.width) &&
                "[--workspace-native-controls-inset:0px]",
              showPaneControls &&
                "[--workspace-controls-right:calc(var(--workspace-native-controls-inset)+4.5rem)] [&_[data-chat-header]]:pr-(--workspace-controls-right)",
              tiled &&
                active &&
                "after:pointer-events-none after:absolute after:inset-0 after:z-50 after:inset-ring after:inset-ring-primary/30",
              !active && !tiled && "hidden",
            )}
            style={tiled ? bounds : undefined}
          >
            <div
              className="flex min-h-0 min-w-0 flex-1 flex-col"
              onPointerDownCapture={activate}
              onFocusCapture={activate}
            >
              <BackgroundThreadContext value={!active || background}>
                <HiddenThreadContext value={hidden}>
                  <TiledThreadContext value={tiled}>
                    <ComposerHandleContext value={active ? composer : null}>
                      <ThreadRouteView target={pane.target} background={!active || background} />
                    </ComposerHandleContext>
                  </TiledThreadContext>
                </HiddenThreadContext>
              </BackgroundThreadContext>
            </div>
            {showPaneControls && (
              <ThreadPaneControls
                maximized={maximized}
                onMaximize={() => {
                  activate();
                  setWorkspace((current) => ({ ...current, maximized: !current.maximized }));
                }}
                onClose={() => close(pane)}
              />
            )}
          </div>
        );
      })}
      {tiled &&
        dividers.map((divider) => (
          <ThreadSplitHandle
            key={divider.id}
            divider={divider}
            origin={
              divider.axis === "x"
                ? workspaceBounds.left + divider.bounds.left
                : workspaceBounds.top + divider.bounds.top
            }
            onResize={resize}
          />
        ))}
    </SidebarInset>
  );
}

function ThreadPaneControls({
  maximized,
  onMaximize,
  onClose,
}: {
  maximized: boolean;
  onMaximize: () => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const maximizeLabel = maximized ? gt("Restore chat panes") : gt("Maximize chat pane");
  const closeLabel = gt("Close chat pane");
  return (
    <div className="absolute top-(--workspace-controls-top) right-[calc(var(--workspace-native-controls-inset)+0.5rem)] z-50 flex h-(--workspace-topbar-height) items-center gap-1 [-webkit-app-region:no-drag]">
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label={maximizeLabel}
              onClick={onMaximize}
            >
              {maximized ? <MinimizeIcon /> : <MaximizeIcon />}
            </Button>
          }
        />
        <TooltipPopup side="bottom">{maximizeLabel}</TooltipPopup>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button variant="ghost-muted" size="icon-xs" aria-label={closeLabel} onClick={onClose}>
              <XIcon />
            </Button>
          }
        />
        <TooltipPopup side="bottom">{closeLabel}</TooltipPopup>
      </Tooltip>
    </div>
  );
}
