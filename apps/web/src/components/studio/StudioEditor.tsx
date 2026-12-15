import "@xyflow/react/dist/base.css";
import {
  Background,
  getNodesBounds,
  getViewportForBounds,
  MarkerType,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type Edge,
} from "@xyflow/react";
import { useGT, useMessages } from "gt-react";
import {
  MinusIcon,
  PlusIcon,
  Redo2Icon,
  RotateCcwIcon,
  ScanIcon,
  BotIcon,
  Undo2Icon,
  UnlinkIcon,
  WorkflowIcon,
} from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode, type KeyboardEvent } from "react";
import { isConfirmDialogActive, requestConfirmDialog } from "~/confirmDialog";
import { useStableCallback } from "~/hooks/useStableCallback";
import { observeResize } from "~/lib/observeResize";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import {
  createNode,
  isResource,
  edit,
  emptyHistory,
  nodeKinds,
  outputs,
  type Edit,
  type Graph,
  type History,
  type Kind,
  type Link,
  type Point,
  type Step,
} from "./studio.logic";
import {
  edgeTypes,
  kinds,
  NodeIcon,
  nodeHeight,
  nodeTypes,
  nodeWidth,
  portLabel,
  type FlowNode,
  type StepProgress,
} from "./StudioNode";
import { StudioReadiness, type StudioProcesses } from "./StudioRules";
import { StudioInspector, stepLabel } from "./StudioInspector";
import { StudioAgentPanel, useStudioAgent, type AskStudio } from "./StudioAgent";
import type { StudioSourceTarget } from "./StudioSource";

type Props = {
  execution?: { activity: ReadonlyMap<string, StepProgress>; label: ReactNode };
  processes?: StudioProcesses | undefined;
  ask?: AskStudio | undefined;
  source?: StudioSourceTarget | undefined;
  status?: ReactNode;
  readOnly?: boolean;
  history: History | undefined;
  write: (history: History) => void;
};
export function StudioEditor(props: Props) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  );
}
function Canvas({
  execution,
  processes,
  ask,
  source,
  history = emptyHistory,
  write,
  status,
  readOnly: locked = false,
}: Props) {
  const gt = useGT();
  const m = useMessages();
  const flow = useReactFlow<FlowNode>();
  const chat = useStudioAgent(history.present);
  const chatting = !!ask && chat.open;
  const graph = chatting && chat.preview ? chat.preview : history.present;
  const readOnly = locked || chatting;
  const askButton = useRef<HTMLButtonElement>(null);
  function closeChat() {
    chat.close();
    askButton.current?.focus();
  }
  const [selection, select] = useState<string | null>(null);
  const [expanded, expand] = useState(false);
  const [library, showLibrary] = useState(false);
  const [problem, report] = useState("");
  const [moving, move] = useState<{ id: string; position: Point } | null>(null);
  const dragging = useRef<string | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const focusNewNode = useRef(false);
  const step = graph.nodes.find((n) => n.id === selection);
  const link = graph.links.find((l) => linkKey(l) === selection);
  const close = useStableCallback(() => {
    const restore = step?.id;
    select(null);
    expand(false);
    report("");
    const element = restore
      ? panel.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${restore}"]`)
      : null;
    (element ?? addButton.current)?.focus({ preventScroll: true });
  });
  const replaceRoute = useStableCallback(
    (action: Extract<Edit, { type: "connect" }>, previous: Graph) => {
      if (!readOnly && history.present === previous)
        write(edit(history, { ...action, replace: true }).history);
    },
  );
  const send = useStableCallback((action: Edit) => {
    if (locked || (chatting && action.type !== "proposal")) return;
    const result = edit(history, action);
    if (result.occupied && action.type === "connect") {
      const current = graph.nodes.find((n) => n.id === result.occupied?.to);
      if (!current) return;
      void requestConfirmDialog(
        gt("Replace the route to {target}?", { target: stepLabel(graph, current) }),
      )?.then((ok) => {
        if (ok) replaceRoute(action, graph);
      });
      return;
    }
    if (result.issue) {
      report(
        result.issue === "duplicate"
          ? gt("Guidance already attached.")
          : gt("These nodes cannot be connected."),
      );
      return;
    }
    report("");
    if (result.history === history) return;
    write(result.history);
    if (action.type === "add") {
      select(action.node.id);
      expand(false);
    } else if (
      selection &&
      !result.history.present.nodes.some((n) => n.id === selection) &&
      !result.history.present.links.some((l) => linkKey(l) === selection)
    ) {
      select(null);
      expand(false);
      addButton.current?.focus();
    }
  });
  function reset() {
    void requestConfirmDialog(gt("Clear all nodes and connections?"), {
      variant: "destructive",
    })?.then((ok) => {
      if (ok) send({ type: "reset" });
    });
  }
  function add(kind: Kind, copy?: Step) {
    const rect = panel.current?.getBoundingClientRect();
    if (!rect) return;
    const center = flow.screenToFlowPosition({
      x: rect.x + rect.width / 2,
      y: rect.y + rect.height / 2,
    });
    const previous = graph.nodes.at(-2);
    const branch =
      step && outputs(step.kind).length === 2
        ? step
        : previous && outputs(previous.kind).length === 2 && step === graph.nodes.at(-1)
          ? previous
          : null;
    const origin = { x: center.x - nodeWidth / 2, y: center.y - nodeHeight / 2 };
    if (step) {
      if (isResource(kind)) {
        origin.x = Math.min(...graph.nodes.map((n) => n.position.x)) - 350;
        origin.y = step.position.y;
      } else if (branch) {
        origin.x = branch.position.x + (branch === step ? -160 : 160);
        origin.y = branch.position.y + 175;
      } else {
        origin.x = step.position.x;
        origin.y = step.position.y + 165;
      }
    }
    let position = origin;
    for (
      let i = 1;
      graph.nodes.some(
        (n) =>
          Math.abs(n.position.x - position.x) < nodeWidth + 42 &&
          Math.abs(n.position.y - position.y) < nodeHeight + 55,
      );
      i++
    ) {
      position = { x: origin.x + (i % 3) * 290, y: origin.y + Math.floor(i / 3) * 165 };
    }
    const node = createNode(kind, m(kinds[kind].label), position);
    focusNewNode.current = !copy;
    showLibrary(false);
    send({ type: "add", node: copy ? { ...copy, id: node.id, position } : node });
  }
  const connect = useStableCallback((c: Connection) => {
    const source = graph.nodes.find((n) => n.id === c.source);
    const port = source && outputs(source.kind).find((p) => p === c.sourceHandle);
    if (!port || c.targetHandle !== (port === "guidance" ? "asset" : "in")) {
      report(gt("These nodes cannot be connected."));
      return;
    }
    send({ type: "connect", link: { from: c.source, port, to: c.target } });
  });
  const baseNodes: FlowNode[] = graph.nodes.map((n, index) => ({
    type: "step",
    id: n.id,
    data: execution ? { ...n, progress: execution.activity.get(n.id) } : n,
    position: n.position,
    width: nodeWidth,
    height: nodeHeight,
    selected: chatting ? chat.focus === n.id : step === n,
    ariaLabel:
      `${index + 1} · ${n.name}` +
      (execution?.activity.get(n.id) ? ` · ${execution.activity.get(n.id)?.label}` : ""),
  }));
  const byId = new Map(baseNodes.map((node) => [node.id, node]));
  const fit = useStableCallback(() => {
    const el = panel.current;
    if (!el || !graph.nodes.length) return;
    const bounds = getNodesBounds(baseNodes);
    const back = graph.links.some((l) => {
      const a = byId.get(l.from),
        b = byId.get(l.to);
      return a && b && l.port !== "guidance" && a.position.y + nodeHeight >= b.position.y;
    });
    void flow.setViewport(
      getViewportForBounds(
        {
          ...bounds,
          x: bounds.x - 18,
          y: bounds.y - 42,
          width: bounds.width + (back ? nodeWidth : 0) + 36,
          height: bounds.height + 84,
        },
        el.clientWidth,
        el.clientHeight,
        0.1,
        1,
        0.08,
      ),
    );
  });
  const reveal = useStableCallback(() => {
    const el = panel.current;
    if (!el || !step || expanded) return;
    const v = flow.getViewport();
    const width = el.clientWidth,
      height = el.clientHeight;
    const right = width - (width >= 640 ? 342 : 12);
    const bottom = height * (width >= 640 ? 1 : 0.42) - 18;
    const zoom = Math.min(v.zoom, (right - 16) / nodeWidth, (bottom - 12) / nodeHeight);
    const x = step.position.x * zoom + v.x,
      y = step.position.y * zoom + v.y;
    const dx = Math.max(12, Math.min(x, right - nodeWidth * zoom)) - x;
    const dy = Math.max(10, Math.min(y, bottom - nodeHeight * zoom)) - y;
    if (dx || dy || zoom !== v.zoom) void flow.setViewport({ x: v.x + dx, y: v.y + dy, zoom });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Reposition the external viewport when the floating editor changes its footprint.
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el || expanded || chatting) return;
    if (step?.id) {
      reveal();
      return observeResize(el, reveal);
    }
    let width = el.clientWidth;
    let height = el.clientHeight;
    return observeResize(el, () => {
      if (width === el.clientWidth && height === el.clientHeight) return;
      width = el.clientWidth;
      height = el.clientHeight;
      fit();
    });
  }, [reveal, step?.id, expanded, chatting, fit]);
  const wasChatting = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Fit the external flow viewport to the proposal and the space left by the panel.
  useLayoutEffect(() => {
    const el = panel.current;
    const refit = chatting || wasChatting.current;
    wasChatting.current = chatting;
    if (!el || !refit || !graph.nodes.length) return;
    fit();
    if (chatting) return observeResize(el, fit);
  }, [chatting, graph, fit]);
  function handleKeys(event: KeyboardEvent<HTMLDivElement>) {
    if (chatting) {
      if (event.key === "Escape") {
        event.stopPropagation();
        closeChat();
      }
      return;
    }
    const target = event.target;
    if (
      library ||
      isConfirmDialogActive() ||
      event.defaultPrevented ||
      !(target instanceof HTMLElement) ||
      !event.currentTarget.contains(target) ||
      target.closest('[role="combobox"][aria-expanded="true"]')
    )
      return;
    if (event.key === "Escape") {
      event.stopPropagation();
      if (dragging.current) {
        dragging.current = null;
        move(null);
      } else if (expanded) expand(false);
      else close();
      return;
    }
    if (target.closest("input,textarea,select,[role=combobox],[contenteditable=true]")) return;
    const id = target.closest<HTMLElement>(".react-flow__node")?.dataset.id;
    const focused = graph.nodes.find((n) => n.id === id);
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
      send({ type: event.shiftKey ? "redo" : "undo" });
    } else if (event.key === "Delete" || event.key === "Backspace") {
      if (!target.closest(".react-flow")) return;
      const selected = focused ?? step;
      if (selected) send({ type: "remove", id: selected.id });
      else if (link) send({ type: "disconnect", link });
      else return;
    } else if (focused && (event.key === "Enter" || event.key === " ")) {
      select(focused.id);
      expand(false);
    } else if (event.key.startsWith("Arrow") && !target.closest("aside")) {
      const offset = event.shiftKey ? 60 : 16;
      const x = event.key === "ArrowRight" ? offset : event.key === "ArrowLeft" ? -offset : 0;
      const y = event.key === "ArrowDown" ? offset : event.key === "ArrowUp" ? -offset : 0;
      if (focused)
        send({
          type: "move",
          id: focused.id,
          position: { x: focused.position.x + x, y: focused.position.y + y },
        });
      else {
        const v = flow.getViewport();
        void flow.setViewport({ ...v, x: v.x - x, y: v.y - y });
      }
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }
  const nodes = moving
    ? baseNodes.map((n) => (n.id === moving.id ? { ...n, position: moving.position } : n))
    : baseNodes;
  const edges: Edge[] = graph.links.map((l) => {
    const from = byId.get(l.from)!;
    const to = byId.get(l.to)!;
    const guidance = l.port === "guidance";
    const color =
      link === l
        ? "var(--primary)"
        : guidance || l.port === "first"
          ? "var(--success-foreground)"
          : l.port === "second"
            ? "var(--warning-foreground)"
            : "var(--muted-foreground)";
    const label = portLabel(from.data, l.port, m);
    return {
      type: "studio",
      id: linkKey(l),
      source: l.from,
      target: l.to,
      sourceHandle: l.port,
      targetHandle: guidance ? "asset" : "in",
      label: l.port === "next" ? undefined : label,
      ariaLabel: `${from.ariaLabel} → ${to.ariaLabel} · ${label}`,
      markerEnd: { type: MarkerType.ArrowClosed, color },
      style: {
        stroke: color,
        strokeWidth: link === l ? 3 : 1.6,
        strokeDasharray: guidance ? "5 4" : undefined,
      },
    };
  });
  return (
    <div className="@container flex min-h-0 flex-1 flex-col" onKeyDownCapture={handleKeys}>
      <div className="flex flex-wrap items-center gap-1 border-b px-3 py-2">
        {execution ? (
          execution.label
        ) : (
          <>
            <Button
              ref={addButton}
              disabled={readOnly}
              size="sm"
              onClick={() => {
                focusNewNode.current = false;
                showLibrary(true);
              }}
            >
              <PlusIcon />
              {gt("Add node")}
            </Button>
            {ask && (
              <Button
                ref={askButton}
                variant="outline"
                size="sm"
                aria-pressed={chatting}
                disabled={locked || (!source?.live && !chatting)}
                onClick={() => {
                  if (chatting) closeChat();
                  else {
                    select(null);
                    expand(false);
                    chat.show();
                  }
                }}
              >
                <BotIcon />
                {gt("Ask Agent")}
              </Button>
            )}
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt("Undo")}
              disabled={readOnly || !history.past.length}
              onClick={() => send({ type: "undo" })}
            >
              <Undo2Icon />
            </Button>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt("Redo")}
              disabled={readOnly || !history.future.length}
              onClick={() => send({ type: "redo" })}
            >
              <Redo2Icon />
            </Button>
          </>
        )}
        <div className="ml-auto flex items-center gap-1">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={gt("Zoom out")}
            onClick={() => void flow.zoomOut()}
          >
            <MinusIcon />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={gt("Zoom in")}
            onClick={() => void flow.zoomIn()}
          >
            <PlusIcon />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={gt("Fit view")}
            onClick={() => {
              close();
              fit();
            }}
          >
            <ScanIcon />
          </Button>
          {!execution && (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt("Reset draft")}
              disabled={readOnly || !nodes.length}
              onClick={reset}
            >
              <RotateCcwIcon />
            </Button>
          )}
        </div>
        {processes && !execution && !chatting && (
          <StudioReadiness graph={graph} processes={processes} inspect={select} />
        )}
        {!chatting && status}
      </div>
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col @min-[720px]:flex-row">
        <div
          ref={panel}
          className="@container relative min-h-0 flex-1 overflow-hidden bg-background"
        >
          <ReactFlow<FlowNode>
            nodes={nodes}
            nodesDraggable={!readOnly}
            nodesConnectable={!readOnly}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            fitView
            fitViewOptions={{ maxZoom: 1, padding: 0.22 }}
            onInit={() => {
              if (graph.nodes.length) fit();
            }}
            minZoom={0.1}
            deleteKeyCode={null}
            multiSelectionKeyCode={null}
            selectionKeyCode={null}
            onNodeClick={(_, node) => {
              if (chatting) {
                chat.focusNode(node.id);
                return;
              }
              report("");
              select(node.id);
              expand(false);
            }}
            onNodeDoubleClick={(_, node) => {
              if (chatting) return;
              select(node.id);
              expand(true);
            }}
            onNodeDragStart={(_, node) => {
              dragging.current = node.id;
            }}
            onNodeDrag={(_, node) => {
              if (dragging.current === node.id) move({ id: node.id, position: node.position });
            }}
            onNodeDragStop={(_, node) => {
              if (dragging.current === node.id)
                send({ type: "move", id: node.id, position: node.position });
              dragging.current = null;
              move(null);
            }}
            onConnect={connect}
            onPaneClick={() => {
              if (!chatting) close();
            }}
            onEdgeClick={(_, edge) => {
              if (chatting) return;
              select(edge.id);
              expand(false);
            }}
            onConnectStart={() => report("")}
            zoomOnDoubleClick={false}
            attributionPosition="bottom-left"
          >
            <Background color="var(--border)" gap={20} size={1.5} />
          </ReactFlow>
          {!nodes.length && !locked && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center">
              <span className="rounded-xl border bg-card p-3 text-muted-foreground shadow-sm">
                <WorkflowIcon className="size-6" />
              </span>
              <h2 className="font-medium">{gt("Build your workflow")}</h2>
              <p className="max-w-sm text-sm text-muted-foreground">
                {chatting
                  ? gt("Describe a change or ask a question…")
                  : gt(
                      "Add a node, then drag between ports or choose a connection in the inspector.",
                    )}
              </p>
            </div>
          )}
          {chatting && chat.preview && (
            <span className="pointer-events-none absolute top-3 left-3 rounded-full border bg-popover px-3 py-1 text-xs font-medium shadow-sm">
              {gt("Preview")}
            </span>
          )}
          {step && !chatting && (
            <StudioInspector
              key={step.id}
              progress={execution?.activity.get(step.id)}
              processes={processes}
              ask={
                ask && source?.live
                  ? () => {
                      select(null);
                      expand(false);
                      chat.show(step);
                    }
                  : undefined
              }
              source={source}
              inspect={select}
              readOnly={readOnly}
              graph={graph}
              step={step}
              expanded={expanded}
              close={close}
              toggle={() => expand(!expanded)}
              send={send}
              duplicate={() => add(step.kind, step)}
            />
          )}
          {link && !readOnly && (
            <div className="absolute inset-x-0 bottom-4 flex justify-center">
              <Button
                size="sm"
                variant="outline"
                onClick={() => send({ type: "disconnect", link })}
              >
                <UnlinkIcon />
                {gt("Disconnect")}
              </Button>
            </div>
          )}
          {problem && (
            <div
              role="alert"
              className="absolute inset-x-2 top-2 z-20 mx-auto w-fit rounded-lg border bg-popover p-2 text-sm shadow"
            >
              {problem}
            </div>
          )}
        </div>
        {ask && (
          <StudioAgentPanel
            processes={processes}
            chat={chat}
            ask={ask}
            base={history.present}
            apply={send}
            close={closeChat}
            disabled={locked || !source?.live}
          />
        )}
      </div>
      <Dialog open={library} onOpenChange={showLibrary}>
        <DialogPopup
          finalFocus={(interaction) => {
            if (panel.current?.contains(document.activeElement)) return false;
            if (interaction !== "touch" && focusNewNode.current) {
              return (
                panel.current?.querySelector<HTMLInputElement>("aside input") ?? addButton.current
              );
            }
            return addButton.current;
          }}
        >
          <DialogHeader>
            <DialogTitle>{gt("Add node")}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="grid grid-cols-2 gap-2">
              {nodeKinds.map((k) => (
                <button
                  type="button"
                  key={k}
                  onClick={() => add(k)}
                  className="flex items-center gap-2 rounded-lg border p-2 text-left text-sm hover:bg-accent"
                >
                  <NodeIcon kind={k} />
                  {m(kinds[k].label)}
                </button>
              ))}
            </div>
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </div>
  );
}
function linkKey(l: Link) {
  return `${l.from}/${l.port}/${l.to}`;
}
