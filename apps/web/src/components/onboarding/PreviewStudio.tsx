import "@xyflow/react/dist/base.css";
import { Background, ReactFlow, getViewportForBounds } from "@xyflow/react";
import { T } from "gt-react";
import { WorkflowIcon } from "lucide-react";
import { useState } from "react";
import { observeResize } from "~/lib/observeResize";
import {
  nodeTypes,
  edgeTypes,
  nodeHeight,
  nodeWidth,
  useStudioGraph,
  type FlowNode,
} from "../studio/StudioNode";
import type { Step, Link } from "../studio/studio.logic";
import type { PreviewExampleProps } from "./PreviewGuide";
import "./previewStudio.css";

const workflow = "Checkout review";
const nodes: Step[] = (
  [
    {
      id: "rules",
      kind: "instructions",
      name: "Project rules",
      position: { x: 0, y: 0 },
      text: "",
      sourcePath: "AGENTS.md",
    },
    {
      id: "plan",
      kind: "agent",
      name: "Draft plan",
      position: { x: 300, y: 0 },
      // oxlint-disable-next-line t3code/no-untranslated-copy -- Sample agent prompt.
      text: "Check shipping edge cases.",
    },
    { id: "review", kind: "approval", name: "Review plan", position: { x: 300, y: 170 }, text: "" },
    {
      id: "implement",
      kind: "agent",
      name: "Implement",
      position: { x: 114, y: 350 },
      // oxlint-disable-next-line t3code/no-untranslated-copy -- Sample agent prompt.
      text: "Update rates and run tests.",
    },
    {
      id: "revise",
      kind: "agent",
      name: "Revise plan",
      position: { x: 486, y: 350 },
      // oxlint-disable-next-line t3code/no-untranslated-copy -- Sample agent prompt.
      text: "Address review feedback.",
    },
  ] as const
).map((node) => ({ ...node, detail: "", first: "", second: "" }));
const compactNodes = nodes.map((node) => {
  const x = node.id === "plan" || node.id === "revise" ? 282 : node.id === "review" ? 141 : 0;
  return { ...node, position: { x, y: node.position.y } };
});
const setup: Link[] = [
  { from: "rules", port: "guidance", to: "plan" },
  { from: "plan", port: "next", to: "review" },
];
const connections: Link[] = [
  { from: "review", port: "first", to: "implement" },
  { from: "review", port: "second", to: "revise" },
  { from: "revise", port: "next", to: "review" },
];

export default function PreviewStudio({
  step,
  stepIndex,
  next,
  guide,
}: Pick<PreviewExampleProps, "step" | "guide"> & {
  stepIndex: number;
  next: () => void;
}) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const compact = size.width < 720;
  const expected = connections[stepIndex];
  const { baseNodes, edges } = useStudioGraph({
    nodes: compact ? compactNodes : nodes,
    links: [...setup, ...connections.slice(0, stepIndex)],
  });
  const measure = (element: HTMLDivElement | null) =>
    element
      ? observeResize(element, ([entry]) => {
          if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
        })
      : undefined;
  // Keep both ends of the active connection in reach in short windows.
  const focusReview = size.height < 260 && expected !== undefined;
  const viewport = getViewportForBounds(
    {
      x: 0,
      y: focusReview ? 155 : 0,
      width: (compact ? 282 : 486) + (focusReview ? 1 : 1.5) * nodeWidth,
      height: 350 + nodeHeight + 36 - (focusReview ? 155 : 0),
    },
    size.width,
    size.height,
    0.1,
    1.25,
    0.08,
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="drag-region flex h-(--workspace-topbar-height) shrink-0 items-center gap-2 border-b ps-(--workspace-controls-left) text-sm font-medium">
        <WorkflowIcon className="size-4" />
        <T>Workflows</T>
        <span className="hidden text-muted-foreground sm:block">/ {workflow}</span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col-reverse md:flex-row md:items-center">
        <div className="flex max-h-[45dvh] shrink-0 flex-col p-3 md:max-h-full md:w-[clamp(18rem,32vw,23rem)] md:p-4">
          {guide}
        </div>
        <div
          ref={measure}
          data-preview-studio={step}
          className="min-h-0 min-w-0 flex-1 self-stretch"
        >
          {size.width > 0 && (
            <ReactFlow<FlowNode>
              id="preview-studio"
              viewport={viewport}
              nodes={baseNodes}
              edges={edges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              nodesDraggable={false}
              nodesConnectable={Boolean(expected)}
              elementsSelectable={false}
              nodesFocusable={false}
              edgesFocusable={false}
              zoomOnScroll={false}
              zoomOnPinch={false}
              zoomOnDoubleClick={false}
              panOnDrag={false}
              autoPanOnConnect={false}
              deleteKeyCode={null}
              attributionPosition="bottom-left"
              isValidConnection={(connection) =>
                Boolean(
                  expected &&
                  connection.source === expected.from &&
                  connection.sourceHandle === expected.port &&
                  connection.target === expected.to &&
                  connection.targetHandle === "in",
                )
              }
              onConnect={next}
            >
              <Background gap={20} size={1.5} color="var(--border)" />
            </ReactFlow>
          )}
        </div>
      </div>
    </div>
  );
}
