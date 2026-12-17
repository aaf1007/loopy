import { studioEvent } from "@t3tools/shared/studio";
import { StudioRules, type StudioProcesses } from "./StudioRules";
import type { StudioModels } from "./StudioModels";
import { useGT, useMessages } from "gt-react";
import {
  BotIcon,
  CopyIcon,
  ExpandIcon,
  Minimize2Icon,
  Trash2Icon,
  UnlinkIcon,
  XIcon,
} from "lucide-react";
import { useRef } from "react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { cn } from "~/lib/utils";
import {
  accepts,
  isResource,
  outputs,
  type Edit,
  type Fields,
  type Graph,
  type Link,
  type Step,
} from "./studio.logic";
import { StudioSource, type StudioSourceTarget } from "./StudioSource";
import { type StepProgress, kinds, NodeIcon, outcomeLabels, portLabel } from "./StudioNode";

export function stepLabel(graph: Graph, node: Step) {
  return `${graph.nodes.indexOf(node) + 1} · ${node.name}`;
}
type Props = {
  progress?: StepProgress | undefined;
  processes?: StudioProcesses | undefined;
  models?: StudioModels | undefined;
  ask?: (() => void) | undefined;
  source?: StudioSourceTarget | undefined;
  readOnly: boolean;
  graph: Graph;
  inspect: (id: string) => void;
  step: Step;
  expanded: boolean;
  send: (edit: Edit) => void;
  close: () => void;
  toggle: () => void;
  duplicate: () => void;
};
export function StudioInspector({
  progress,
  processes,
  models,
  ask,
  source,
  graph,
  inspect,
  step,
  expanded,
  send,
  close,
  toggle,
  duplicate,
  readOnly,
}: Props) {
  const gt = useGT();
  const m = useMessages();
  const token = useRef(Symbol());
  const connected = graph.links.some((l) => l.from === step.id || l.to === step.id);
  const ports = studioEvent(step) && !connected ? [] : outputs(step.kind);
  function field(key: keyof Fields, label: string, area = false, placeholder?: string) {
    const props = {
      "aria-label": label,
      readOnly,
      maxLength: 100_000,
      value: step[key],
      placeholder,
      onFocus: () => {
        token.current = Symbol();
      },
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
        send({
          type: "update",
          id: step.id,
          fields: { [key]: e.target.value },
          token: token.current,
        }),
    };
    return (
      <label className="grid min-w-0 gap-1.5 text-xs text-muted-foreground">
        {label}
        {area ? <Textarea {...props} rows={expanded ? 8 : 3} /> : <Input {...props} />}
      </label>
    );
  }
  const extra =
    step.kind === "agent"
      ? gt("Expected output")
      : step.kind === "hook"
        ? gt("Event description")
        : step.kind === "process"
          ? gt("Steps, one per line")
          : isResource(step.kind)
            ? gt("Source label")
            : null;
  const incoming = graph.links.filter(
    (l) => l.to === step.id || (l.from === step.id && l.port === "guidance"),
  );
  function connection(link: Link) {
    const source = graph.nodes.find((n) => n.id === link.from);
    const to = graph.nodes.find((n) => n.id === link.to);
    if (!source || !to) return null;
    const label = `${stepLabel(graph, source)} → ${stepLabel(graph, to)}`;
    const other = source === step ? to : source;
    return (
      <div
        key={`${link.from}-${link.port}-${link.to}`}
        className="flex items-center gap-1 rounded-lg border p-2 text-xs"
      >
        <button
          type="button"
          className="min-w-0 flex-1 text-left hover:underline"
          onClick={() => inspect(other.id)}
        >
          <span className="block truncate font-medium">{portLabel(source, link.port, m)}</span>
          <span className="block wrap-anywhere text-muted-foreground">{label}</span>
          {other.sourcePath && (
            <span className="mt-1 block font-mono text-2xs wrap-anywhere">{other.sourcePath}</span>
          )}
        </button>
        <Button
          size="icon-sm"
          variant="ghost"
          disabled={readOnly}
          aria-label={gt("Disconnect {route}", { route: label })}
          onClick={() => send({ type: "disconnect", link })}
        >
          <UnlinkIcon />
        </Button>
      </div>
    );
  }
  const { first, second } = outcomeLabels(step, m);
  return (
    <aside
      className={cn(
        "absolute z-10 flex flex-col overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-xl",
        expanded
          ? "inset-3 mx-auto max-w-2xl"
          : "inset-x-2 bottom-2 h-[58%] @min-[640px]:inset-x-auto @min-[640px]:inset-y-3 @min-[640px]:right-3 @min-[640px]:h-auto @min-[640px]:w-76",
      )}
    >
      <div className="flex items-center gap-2 border-b p-3">
        <NodeIcon kind={step.kind} />
        <h2 className="flex-1 truncate text-sm font-medium">{m(kinds[step.kind].label)}</h2>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={expanded ? gt("Collapse") : gt("Expand")}
          onClick={toggle}
        >
          {expanded ? <Minimize2Icon /> : <ExpandIcon />}
        </Button>
        <Button size="icon-sm" variant="ghost" aria-label={gt("Close")} onClick={close}>
          <XIcon />
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-4">
        {ask && !readOnly && (
          <Button variant="outline" size="sm" onClick={ask}>
            <BotIcon />
            {gt("Ask about this node")}
          </Button>
        )}
        {progress && (
          <div className="rounded-lg border bg-muted/30 p-3 text-xs">
            <strong>{progress.label}</strong>
            {progress.output && (
              <p className="mt-2 max-h-64 overflow-y-auto whitespace-pre-wrap wrap-anywhere">
                {progress.output}
              </p>
            )}
          </div>
        )}
        {field("name", gt("Name"))}
        {source && isResource(step.kind) && (
          <StudioSource
            key={source.cwd}
            target={source}
            step={step}
            send={send}
            readOnly={readOnly}
          />
        )}
        {processes && (
          <StudioRules
            step={step}
            processes={processes}
            models={models}
            send={send}
            readOnly={readOnly}
            connected={connected}
          />
        )}
        {!step.sourcePath &&
          !(processes && (step.kind === "condition" || step.settings?.kind === "validation")) &&
          field("text", m(kinds[step.kind].body), true)}
        {!step.sourcePath &&
          step.settings?.kind !== "process" &&
          extra &&
          field("detail", extra, step.kind === "process")}
        {ports.length === 2 && (
          <>
            {field("first", gt("First outcome"), false, first)}
            {field("second", gt("Second outcome"), false, second)}
            {first === second && (
              <p role="alert" className="text-xs text-destructive">
                {gt("Choose distinct outcome labels.")}
              </p>
            )}
          </>
        )}
        {(ports.length > 0 || incoming.length > 0) && (
          <h3 className="border-t pt-3 text-xs font-semibold">{gt("Connections")}</h3>
        )}
        {ports.map((port) => {
          const targets = graph.nodes.filter(
            (n) =>
              n !== step &&
              !studioEvent(n) &&
              accepts(n.kind, port) &&
              !(
                port === "guidance" && graph.links.some((l) => l.from === step.id && l.to === n.id)
              ),
          );
          const existing =
            port === "guidance"
              ? undefined
              : graph.links.find((l) => l.from === step.id && l.port === port);
          const current = targets.find((n) => n.id === existing?.to);
          const label = portLabel(step, port, m);
          return (
            <div key={port} className="grid gap-1.5 text-xs text-muted-foreground">
              <span className="truncate">{label}</span>
              <Select
                value={current?.id ?? null}
                disabled={readOnly || !targets.length}
                onValueChange={(id) => {
                  if (id) send({ type: "connect", link: { from: step.id, port, to: id } });
                }}
              >
                <SelectTrigger aria-label={label}>
                  <SelectValue>
                    {current
                      ? stepLabel(graph, current)
                      : targets.length
                        ? gt("Choose target")
                        : gt("No targets")}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {targets.map((n) => (
                    <SelectItem key={n.id} value={n.id}>
                      {stepLabel(graph, n)}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
              {existing && !readOnly && (
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => send({ type: "disconnect", link: existing })}
                >
                  <UnlinkIcon />
                  {gt("Disconnect")}
                </Button>
              )}
            </div>
          );
        })}
        {incoming.map(connection)}
      </div>
      {!readOnly && (
        <div className="flex justify-between gap-2 border-t p-3">
          <Button size="sm" variant="outline" onClick={duplicate}>
            <CopyIcon />
            {gt("Duplicate")}
          </Button>
          <Button
            size="sm"
            variant="ghost-destructive"
            onClick={() => send({ type: "remove", id: step.id })}
          >
            <Trash2Icon />
            {gt("Remove")}
          </Button>
        </div>
      )}
    </aside>
  );
}
