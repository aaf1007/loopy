import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { MaximizeIcon, MinimizeIcon, XIcon } from "lucide-react";
import { useLayoutEffect, useState } from "react";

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
  nextPaneId,
  paneTargetKey,
  positionThreadPanes,
  resizeThreadSplit,
  threadPanes,
  type ThreadDropZone,
  type ThreadLayout,
  type ThreadPane,
} from "./chat/threadLayout";
import { ThreadSplitHandle } from "./chat/ThreadSplitHandle";
import { ThreadRouteView } from "./ThreadRouteView";
import { Button } from "./ui/button";
import { SidebarInset } from "./ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "./ui/tooltip";

import {
  addGroup,
  currentGroup,
  groupContaining,
  removePane,
  routeSplitViews,
  updateGroup,
  useSplitViews,
} from "./chat/splitViews";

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
  const saved = useSplitViews();
  const hasDraft =
    target.kind === "draft" ||
    saved.groups.some((group) =>
      threadPanes(group.layout).some((pane) => pane.target.kind === "draft"),
    );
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
  const routeKey = paneTargetKey(target);
  const state = routeSplitViews(saved, target, redirects, drafts);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publish router and draft redirects to the sidebar before paint
  useLayoutEffect(() => {
    if (state !== saved && useSplitViews.getState() === saved) useSplitViews.setState(state);
  }, [state, saved]);
  const group = currentGroup(state);
  // Keep pointer movement local to the canvas. Commit one ratio to the sidebar and storage on release.
  const [preview, setPreview] = useState<{ groupId: number; id: number; ratio: number } | null>(
    null,
  );
  const layout: ThreadLayout =
    group && group.id === preview?.groupId
      ? resizeThreadSplit(group.layout, preview.id, preview.ratio)
      : (group?.layout ?? { kind: "pane", id: 0, target });
  const activeId = group?.activeId ?? 0;
  const maximized = state.maximized;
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
    const next = dropIntoThreadPane(layout, {
      paneId: pane.id,
      ref,
      zone,
      newId: nextPaneId(layout),
    });
    if (group) updateGroup({ ...group, layout: next });
    else useSplitViews.setState(addGroup(state, next, activeId));
    if (zone === "center" && pane.id === activeId) select({ kind: "server", threadRef: ref });
  };
  const close = (pane: ThreadPane) => {
    if (!group) return;
    const next = threadPanes(layout).find((other) => other.id !== pane.id);
    useSplitViews.setState(removePane(state, group, pane.id));
    if (pane.id === activeId && next) select(next.target);
  };
  const resize = (id: number, ratio: number) => {
    if (group) updateGroup({ ...group, layout: resizeThreadSplit(group.layout, id, ratio) });
  };
  return (
    <SidebarInset
      ref={measureWorkspace}
      data-thread-workspace=""
      className="h-full min-h-0 overflow-hidden overscroll-y-none"
      inert={background}
    >
      {panes.map(({ pane, bounds }, index) => {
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
                accepts: (ref) =>
                  !groupContaining(state, scopedThreadKey(ref)) &&
                  !panes.some(
                    (other) =>
                      paneTargetKey(resolveTarget(other.pane.target)) === scopedThreadKey(ref),
                  ),
                drop: (ref, zone) => drop(pane, ref, zone),
              });
            }}
            data-thread-pane={paneTargetKey(resolveTarget(pane.target))}
            data-thread-pane-active={active}
            data-thread-tiled={tiled || undefined}
            className={cn(
              "absolute flex min-h-0 min-w-0 flex-col",
              tiled
                ? "@container/thread-pane [contain:layout_paint] [--chat-pane-gutter:1.75rem] [--workspace-topbar-height:3.5rem] has-data-bot-home:[--workspace-topbar-height:4.1875rem]"
                : "inset-0",
              tiled &&
                (bounds.top > 0 || bounds.left > 0) &&
                "[--workspace-titlebar-content-left:1.25rem]",
              tiled &&
                (bounds.top > 0 || bounds.left + bounds.width < workspaceBounds.width) &&
                "[--workspace-native-controls-inset:0px]",
              showPaneControls &&
                "[--workspace-controls-right:calc(var(--workspace-native-controls-inset)+4.5rem)] [&_[data-chat-header]]:pr-(--workspace-controls-right)",
              showPaneControls &&
                panes.length > 4 &&
                "[--workspace-controls-right:calc(var(--workspace-native-controls-inset)+6rem)]",
              tiled &&
                active &&
                "after:pointer-events-none after:absolute after:top-[calc(var(--workspace-topbar-height)/2)] after:left-2 after:z-50 after:h-4 after:w-[3px] after:-translate-y-1/2 after:rounded-full after:bg-conversation-accent",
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
                      {/* Keep the draft editor mounted until its route finishes redirecting. */}
                      <ThreadRouteView
                        target={
                          active &&
                          target.kind === "draft" &&
                          paneTargetKey(pane.target) === state.routeKey
                            ? target
                            : pane.target
                        }
                        background={!active || background}
                      />
                    </ComposerHandleContext>
                  </TiledThreadContext>
                </HiddenThreadContext>
              </BackgroundThreadContext>
            </div>
            {showPaneControls && (
              <ThreadPaneControls
                number={panes.length > 4 ? index + 1 : null}
                maximized={maximized}
                onMaximize={() => {
                  activate();
                  useSplitViews.setState({ maximized: !maximized });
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
            onPreview={(id, ratio) =>
              setPreview(group && ratio !== null ? { groupId: group.id, id, ratio } : null)
            }
          />
        ))}
    </SidebarInset>
  );
}

function ThreadPaneControls({
  number,
  maximized,
  onMaximize,
  onClose,
}: {
  number: number | null;
  maximized: boolean;
  onMaximize: () => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const maximizeLabel = maximized ? gt("Restore chat panes") : gt("Maximize chat pane");
  const closeLabel = gt("Close chat pane");
  return (
    <div className="absolute top-(--workspace-controls-top) right-[calc(var(--workspace-native-controls-inset)+0.5rem)] z-50 flex h-(--workspace-topbar-height) items-center gap-1 [-webkit-app-region:no-drag]">
      {number !== null && (
        <span className="rounded bg-muted px-1 text-xs font-medium tabular-nums text-muted-foreground">
          {number}
        </span>
      )}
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
