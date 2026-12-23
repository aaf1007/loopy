import {
  type AgentCursorPointer,
  type AgentCursorView,
  mountAgentCursor,
} from "@t3tools/client-runtime/preview/agent-cursor";
import { agentCursorLabel } from "@t3tools/client-runtime/preview/agent-cursor-label";
import { useMessages } from "gt-react";
import { type Ref, useEffect, useEffectEvent, useImperativeHandle, useRef } from "react";

import { followBrowserPointer, forgetBrowserPointer } from "~/browser/browserPointerStore";
import { useBrowserSurfaceStore } from "~/browser/browserSurfaceStore";

import { previewBridge } from "./previewBridge";

type ProjectPoint = Parameters<typeof mountAgentCursor>[1]["project"];

export type AgentCursorHandle = Omit<AgentCursorView, "dispose">;

/** The agent's cursor over a page that fills this component's positioned parent. */
export function AgentCursorLayer({
  ref,
  ...props
}: {
  readonly project: ProjectPoint;
  readonly onArrived: (sequence: number, drawn: boolean) => void;
  readonly ref?: Ref<AgentCursorHandle>;
}) {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<AgentCursorView | null>(null);
  const resolve = useMessages();
  const project = useEffectEvent(props.project);
  const onArrived = useEffectEvent(props.onArrived);
  const label = useEffectEvent((action: string) => agentCursorLabel(action, resolve));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mounts the cursor's own DOM, which moves every frame without rendering React
  useEffect(() => {
    const view = mountAgentCursor(layerRef.current!, {
      project: (point) => project(point),
      label: (action) => label(action),
      onArrived: (sequence, drawn) => onArrived(sequence, drawn),
    });
    viewRef.current = view;
    return () => {
      viewRef.current = null;
      view.dispose();
    };
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      apply: (pointer: AgentCursorPointer) => viewRef.current?.apply(pointer),
      relayout: () => viewRef.current?.relayout(),
      hide: () => viewRef.current?.hide(),
    }),
    [],
  );

  return (
    <div
      ref={layerRef}
      className="pointer-events-none absolute inset-0 z-40 overflow-hidden text-primary [--agent-cursor-label-text:var(--background)] [--agent-cursor-label:var(--foreground)] dark:[--agent-cursor-label-text:var(--popover-foreground)] dark:[--agent-cursor-label:var(--popover)]"
    />
  );
}

/** The agent's cursor over a tab that the desktop app draws itself. */
export function AgentBrowserCursor(props: {
  readonly tabId: string;
  readonly zoomFactor: number;
  readonly controller: "human" | "agent" | "none";
}) {
  const { tabId, zoomFactor, controller } = props;
  const content = useBrowserSurfaceStore((state) => state.byTabId[tabId]?.content ?? null);
  const cursorRef = useRef<AgentCursorHandle | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the imperative cursor over its point when the page's box or zoom changes
  useEffect(() => {
    cursorRef.current?.relayout();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Both change where `project` puts the point, which nothing else reports.
  }, [content, zoomFactor]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hides the imperative cursor when the desktop reports a person using the page
  useEffect(() => {
    if (controller !== "human") return;
    forgetBrowserPointer(tabId);
    cursorRef.current?.hide();
  }, [controller, tabId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes the imperative cursor to the desktop's pointer events
  useEffect(() => followBrowserPointer(tabId, (event) => cursorRef.current?.apply(event)), [tabId]);

  return (
    <AgentCursorLayer
      ref={cursorRef}
      project={(point) => {
        const scale = zoomFactor * (content?.scale ?? 1);
        return {
          x: point.x * scale + (content?.x ?? 0) - (content?.scrollLeft ?? 0),
          y: point.y * scale + (content?.y ?? 0) - (content?.scrollTop ?? 0),
        };
      }}
      onArrived={(sequence, drawn) => void previewBridge?.pointerArrived(tabId, sequence, drawn)}
    />
  );
}
