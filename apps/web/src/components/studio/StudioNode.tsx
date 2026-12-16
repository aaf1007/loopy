import {
  Handle,
  MarkerType,
  type Edge,
  Position,
  type NodeProps,
  type Node,
  BaseEdge,
  type EdgeProps,
  getSmoothStepPath,
} from "@xyflow/react";
import { studioEvent } from "@t3tools/shared/studio";
import { msg, useMessages } from "gt-react";
import {
  BotIcon,
  BoxIcon,
  GitBranchIcon,
  LinkIcon,
  FileTextIcon,
  WorkflowIcon,
  ShieldCheckIcon,
  WebhookIcon,
  SquareTerminalIcon,
  OctagonXIcon,
  ZapIcon,
} from "lucide-react";
import { cn } from "~/lib/utils";
import type { MessageResolver } from "~/i18n/messages";
import {
  accepts,
  isResource,
  outputs,
  type Kind,
  type Port,
  type Step,
  type Link,
  type Graph,
} from "./studio.logic";

export const kinds = {
  trigger: {
    label: msg("Trigger"),
    icon: ZapIcon,
    color: "text-success-foreground",
    body: msg("Start description"),
  },
  agent: {
    label: msg("Agent"),
    icon: BotIcon,
    color: "text-info-foreground",
    body: msg("Instructions"),
  },
  approval: {
    label: msg("Approval"),
    icon: ShieldCheckIcon,
    color: "text-warning-foreground",
    body: msg("Question"),
  },
  condition: {
    label: msg("Condition"),
    icon: GitBranchIcon,
    color: "text-warning-foreground",
    body: msg("Condition"),
  },
  process: {
    label: msg("Process"),
    icon: WorkflowIcon,
    color: "text-guest-foreground",
    body: msg("Purpose"),
  },
  skill: {
    label: msg("Skill"),
    icon: BoxIcon,
    color: "text-success-foreground",
    body: msg("Draft text"),
  },
  instructions: {
    label: msg("Instructions"),
    icon: FileTextIcon,
    color: "text-info-foreground",
    body: msg("Draft text"),
  },
  validation: {
    label: msg("Validation"),
    icon: SquareTerminalIcon,
    color: "text-success-foreground",
    body: msg("Check or command"),
  },
  hook: {
    label: msg("Hook"),
    icon: WebhookIcon,
    color: "text-guest-foreground",
    body: msg("Intended action"),
  },
  stop: {
    label: msg("Stop"),
    icon: OctagonXIcon,
    color: "text-muted-foreground",
    body: msg("Closing message"),
  },
};

export function outcomeLabels(step: Step, m: MessageResolver) {
  return {
    first: step.first.trim() || m(step.kind === "approval" ? msg("Approve") : msg("Yes")),
    second: step.second.trim() || m(step.kind === "approval" ? msg("Revise") : msg("No")),
  };
}
export function portLabel(step: Step, port: Port, m: MessageResolver) {
  switch (port) {
    case "next":
      return m(msg("Next step"));
    case "guidance":
      return m(msg("Guidance"));
    case "first":
    case "second": {
      const labels = outcomeLabels(step, m);
      return labels.first === labels.second
        ? `${port === "first" ? 1 : 2} · ${labels[port]}`
        : labels[port];
    }
  }
}
export function NodeIcon({ kind }: { kind: Kind }) {
  const { icon: Icon, color } = kinds[kind];
  return (
    <span
      className={cn(
        "inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-current/10",
        color,
      )}
    >
      <Icon className="size-4.5" />
    </span>
  );
}
export type StepProgress = {
  label: string;
  tone: "active" | "waiting" | "complete" | "failed" | "inactive";
  output: string;
};
export type FlowNode = Node<Step & { progress?: StepProgress | undefined }, "step">;
export const nodeWidth = 208;
export const nodeHeight = 88;

const portClass =
  "size-3! rounded-full border-2 bg-background! border-muted-foreground hover:bg-primary! after:absolute after:-inset-1.5 after:content-['']";
function StudioNode({ data, selected }: NodeProps<FlowNode>) {
  const m = useMessages();
  const k = data.kind;
  const event = studioEvent(data);
  const ports = event ? [] : outputs(k);
  return (
    <div
      className={cn(
        "relative flex h-full flex-col rounded-xl border bg-popover text-popover-foreground shadow-md",
        selected ? "border-primary ring-3 ring-primary/20" : "border-foreground/20",
        data.progress?.tone === "active" && "border-info-foreground ring-2 ring-info-foreground/15",
        data.progress?.tone === "waiting" &&
          "border-warning-foreground ring-2 ring-warning-foreground/20",
        data.progress?.tone === "complete" && "border-success-foreground/60",
        data.progress?.tone === "failed" && "border-destructive",
      )}
    >
      {!event && accepts(k, "next") && (
        <Handle type="target" id="in" className={portClass} position={Position.Top} />
      )}
      {accepts(k, "guidance") && (
        <Handle
          type="target"
          id="asset"
          position={Position.Left}
          className={cn(portClass, "border-success-foreground")}
        />
      )}
      <div className="flex min-h-0 flex-1 items-center gap-2.5 px-3">
        <NodeIcon kind={k} />
        <div className="min-w-0">
          <div className={cn("truncate text-2xs font-medium", kinds[k].color)}>
            {m(kinds[k].label)}
          </div>
          <div className="truncate text-sm font-semibold">{data.name || m(kinds[k].label)}</div>
        </div>
      </div>
      <div className="flex h-7 items-center justify-between gap-2 border-t px-3 text-xs text-muted-foreground">
        {data.progress ? (
          <span
            className={cn(
              "flex items-center gap-1.5 truncate font-medium",
              data.progress.tone === "complete" && "text-success-foreground",
              data.progress.tone === "waiting" && "text-warning-foreground",
              data.progress.tone === "active" && "text-info-foreground",
              data.progress.tone === "failed" && "text-destructive",
            )}
          >
            <span className="size-1.5 rounded-full bg-current" />
            {data.progress.label}
          </span>
        ) : ports.length === 2 ? (
          ports.map((port) => (
            <span key={port} className="flex-1 truncate text-center">
              {portLabel(data, port, m)}
            </span>
          ))
        ) : event ? (
          <span className="truncate">
            {m(
              {
                start: msg("Workflow starts"),
                finish: msg("Workflow finishes"),
                beforeAgent: msg("Before each agent"),
                afterAgent: msg("After each agent"),
                answered: msg("After a decision"),
              }[event],
            )}
          </span>
        ) : data.settings?.kind === "process" ? (
          <span className="flex min-w-0 items-center gap-1.5">
            <LinkIcon className="size-3 shrink-0" />
            <span className="truncate">{m(msg("Linked workflow"))}</span>
          </span>
        ) : data.sourcePath ? (
          <span className="flex min-w-0 items-center gap-1.5">
            <LinkIcon className="size-3 shrink-0" />
            <span className="truncate">{data.sourcePath}</span>
          </span>
        ) : (
          <span className="truncate">{data.text || m(kinds[k].body)}</span>
        )}
      </div>
      {ports.map((port) => (
        <Handle
          type="source"
          key={port}
          id={port}
          title={portLabel(data, port, m)}
          position={isResource(k) ? Position.Right : Position.Bottom}
          className={cn(
            portClass,
            port === "first" && "left-1/4! border-success-foreground",
            port === "second" && "left-3/4! border-warning-foreground",
            port === "guidance" && "border-success-foreground",
          )}
        />
      ))}
    </div>
  );
}

function StudioLink(props: EdgeProps) {
  const { sourceX: x, sourceY: y, targetX: tx, targetY: ty } = props;
  const back = props.sourceHandleId !== "guidance" && ty < y;
  const outside = Math.max(x, tx) + nodeWidth;
  const [path, lx, ly] = getSmoothStepPath({ ...props, borderRadius: 12, offset: 24 });
  return (
    <BaseEdge
      id={props.id}
      style={props.style}
      {...(props.markerEnd ? { markerEnd: props.markerEnd } : {})}
      label={props.label}
      path={
        back
          ? `M ${x} ${y} v 16 q 0 12 12 12 H ${outside - 12} q 12 0 12 -12 V ${ty - 16} q 0 -12 -12 -12 H ${tx + 12} q -12 0 -12 12 V ${ty}`
          : path
      }
      labelX={back ? outside : lx}
      labelY={back ? (ty + y) / 2 : ly}
      labelStyle={{ fill: "var(--foreground)", fontSize: 11 }}
      labelBgStyle={{ fill: "var(--popover)" }}
      labelBgBorderRadius={5}
    />
  );
}
export const nodeTypes = { step: StudioNode };
export const edgeTypes = { studio: StudioLink };

export function linkKey(l: Link) {
  return `${l.from}/${l.port}/${l.to}`;
}

export function useStudioGraph(
  graph: Graph,
  {
    selectedNode,
    selectedLink,
    activity,
  }: {
    selectedNode?: string | null | undefined;
    selectedLink?: Link | undefined;
    activity?: ReadonlyMap<string, StepProgress> | undefined;
  } = {},
) {
  const m = useMessages();
  const baseNodes: FlowNode[] = graph.nodes.map((n, index) => ({
    type: "step",
    id: n.id,
    data: activity ? { ...n, progress: activity.get(n.id) } : n,
    position: n.position,
    width: nodeWidth,
    height: nodeHeight,
    selected: selectedNode === n.id,
    ariaLabel:
      `${index + 1} · ${n.name}` + (activity?.has(n.id) ? ` · ${activity.get(n.id)?.label}` : ""),
  }));
  const byId = new Map(baseNodes.map((node) => [node.id, node]));
  const edges: Edge[] = graph.links.map((l) => {
    const id = linkKey(l);
    const selected = selectedLink === l;
    const from = byId.get(l.from)!;
    const to = byId.get(l.to)!;
    const guidance = l.port === "guidance";
    const color = selected
      ? "var(--primary)"
      : guidance || l.port === "first"
        ? "var(--success-foreground)"
        : l.port === "second"
          ? "var(--warning-foreground)"
          : "var(--muted-foreground)";
    const label = portLabel(from.data, l.port, m);
    return {
      type: "studio",
      id,
      source: l.from,
      target: l.to,
      sourceHandle: l.port,
      targetHandle: guidance ? "asset" : "in",
      label: l.port === "next" ? undefined : label,
      ariaLabel: `${from.ariaLabel} → ${to.ariaLabel} · ${label}`,
      markerEnd: { type: MarkerType.ArrowClosed, color },
      style: {
        stroke: color,
        strokeWidth: selected ? 3 : 1.6,
        strokeDasharray: guidance ? "5 4" : undefined,
      },
    };
  });

  return { baseNodes, byId, edges };
}
