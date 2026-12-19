import {
  studioStepModel,
  type StudioRule,
  type StudioSettings,
  type StudioSummary,
} from "@t3tools/contracts";
import {
  analyzeStudioGraph,
  studioEvent,
  studioRule,
  type StudioIssue,
} from "@t3tools/shared/studio";
import { useGT, useMessages } from "gt-react";
import { ArrowUpRightIcon, ListChecksIcon, TriangleAlertIcon } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { useClientSettings } from "../../hooks/useSettings";
import { Input } from "../ui/input";
import type { Edit, Graph, Step } from "./studio.logic";
import { Choice } from "./StudioChoice";
import { studioAutomationLabel } from "./studioAutomation.logic";
import { StudioTriggerSettings } from "./StudioTriggerSettings";
import { missingModel, StudioModelPicker, type StudioModels } from "./StudioModels";

export type StudioProcesses = {
  items: readonly StudioSummary[];
  current: string;
  open: (workflowId: string) => void;
};

function useRuleLabels() {
  const gt = useGT();
  return {
    conversation: { continue: gt("Continue the conversation"), fresh: gt("Separate agent thread") },
    trigger: {
      any: gt("Any start"),
      manual: gt("Run from Studio"),
      chat: gt("Send from chat"),
      process: gt("Called by a process"),
    },
    event: {
      inline: gt("When reached"),
      start: gt("Workflow starts"),
      beforeAgent: gt("Before each agent"),
      afterAgent: gt("After each agent"),
      answered: gt("After a decision"),
      finish: gt("Workflow finishes"),
    },
    action: { agent: gt("Ask an agent"), note: gt("Record a note") },
    field: {
      request: gt("Original request"),
      result: gt("Last result"),
      decision: gt("Last decision"),
      feedback: gt("Review feedback"),
    },
    operator: {
      contains: gt("Contains"),
      excludes: gt("Does not contain"),
      equals: gt("Equals"),
      startsWith: gt("Starts with"),
      empty: gt("Is empty"),
      present: gt("Is not empty"),
    },
  };
}

export function StudioSettingsPreview({
  settings,
  workflows,
}: {
  settings: StudioSettings | undefined;
  workflows: readonly Pick<StudioSummary, "id" | "name">[] | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const timestampFormat = useClientSettings((current) => current.timestampFormat);
  const labels = useRuleLabels();
  function describe(rule: StudioRule) {
    return [
      labels.field[rule.field],
      labels.operator[rule.operator],
      rule.operator === "empty" || rule.operator === "present" ? null : rule.value,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  if (!settings) return gt("Reset to default");
  switch (settings.kind) {
    case "agent":
      return [labels.conversation[settings.fresh ? "fresh" : "continue"], settings.model?.model]
        .filter(Boolean)
        .join(" · ");
    case "trigger":
      return [
        labels.trigger[settings.on],
        settings.automation &&
          studioAutomationLabel(settings.automation, timestampFormat, undefined, messages),
      ]
        .filter(Boolean)
        .join(" · ");
    case "hook":
      return [
        labels.event[settings.on],
        labels.action[settings.action],
        settings.rule && describe(settings.rule),
      ]
        .filter(Boolean)
        .join(" · ");
    case "process":
      return (
        workflows?.find((item) => item.id === settings.workflowId)?.name ??
        gt("Unavailable workflow")
      );
    case "condition":
    case "validation":
      return describe(settings.rule);
  }
}

export function StudioRules({
  step,
  send,
  readOnly,
  processes,
  models,
  connected,
}: {
  step: Step;
  send: (edit: Edit) => void;
  readOnly: boolean;
  processes: StudioProcesses;
  models: StudioModels | undefined;
  connected: boolean;
}) {
  const gt = useGT();
  const labels = useRuleLabels();
  const token = useRef(Symbol());
  const { settings, kind } = step;
  function configure(next: StudioSettings | null, typing = false) {
    send({
      type: "configure",
      id: step.id,
      settings: next,
      ...(typing ? { token: token.current } : {}),
    });
  }
  if (kind === "process") {
    const id = settings?.kind === "process" ? settings.workflowId : "";
    const choices = processes.items.filter(
      (item) => !item.archived && item.id !== processes.current,
    );
    const selected = choices.find((item) => item.id === id);
    return (
      <>
        <Choice<string>
          label={gt("Run process")}
          value={id}
          disabled={readOnly}
          options={Object.fromEntries([
            ["", gt("Steps on this node")],
            ...(id && !selected ? [[id, gt("Unavailable workflow")]] : []),
            ...choices.map((item) => [item.id, item.name]),
          ])}
          change={(workflowId) => configure(workflowId ? { kind, workflowId } : null)}
        />
        {selected && (
          <Button size="sm" variant="outline" onClick={() => processes.open(id)}>
            <ArrowUpRightIcon />
            {gt("Open linked workflow")}
          </Button>
        )}
        {id && !selected && (
          <p role="alert" className="text-xs text-destructive">
            {gt("Choose an active workflow in this project.")}
          </p>
        )}
        {!choices.length && !id && (
          <p className="text-xs text-muted-foreground">
            {gt("Save another workflow in this project to reuse it here.")}
          </p>
        )}
      </>
    );
  }
  if (kind === "agent") {
    const agent: Extract<StudioSettings, { kind: "agent" }> =
      settings?.kind === "agent" ? settings : { kind, fresh: false };
    const label = gt("Model");
    return (
      <>
        <Choice
          label={gt("Conversation")}
          value={agent.fresh ? "fresh" : "continue"}
          disabled={readOnly}
          options={labels.conversation}
          change={(value) => configure({ ...agent, fresh: value === "fresh" })}
        />
        {models && (
          <div className="grid min-w-0 gap-1.5 text-xs text-muted-foreground">
            <span>{label}</span>
            <StudioModelPicker
              catalog={models.steps}
              label={label}
              value={agent.model}
              fallbackLabel={gt("Default model")}
              disabled={readOnly}
              change={(model) => {
                const { model: _previous, ...rest } = agent;
                configure(model ? { ...rest, model } : rest);
              }}
            />
            {missingModel(models.steps, agent.model) ? (
              <p role="alert" className="text-destructive">
                {gt(
                  "This model’s provider is unavailable here. Enable it or choose another model before running.",
                )}
              </p>
            ) : (
              !agent.model && (
                <span>
                  {gt(
                    "Uses the conversation’s model, or the project default when run from Studio.",
                  )}
                </span>
              )
            )}
          </div>
        )}
      </>
    );
  }
  if (kind === "trigger") {
    const trigger = settings?.kind === "trigger" ? settings : ({ kind, on: "any" } as const);
    return (
      <>
        <Choice
          label={gt("Start when")}
          value={trigger.on}
          disabled={readOnly}
          options={labels.trigger}
          change={(on) => configure({ ...trigger, on })}
        />
        <StudioTriggerSettings
          trigger={trigger}
          readOnly={readOnly}
          configure={configure}
          startTyping={() => {
            token.current = Symbol();
          }}
        />
      </>
    );
  }
  if (kind === "approval")
    return (
      <p className="text-xs text-muted-foreground">
        {gt("Each visit waits for a new human decision. Connect both outcomes.")}
      </p>
    );
  if (kind !== "hook" && kind !== "validation" && kind !== "condition") return null;
  const rule = studioRule(step);
  const hook =
    settings?.kind === "hook"
      ? settings
      : ({ kind: "hook", on: "inline", action: "agent" } as const);
  function changeRule(next: StudioRule | undefined, typing = false) {
    if (kind === "hook") {
      const { kind, on, action } = hook;
      configure({ kind, on, action, ...(next ? { rule: next } : {}) }, typing);
    } else if (kind === "validation" || kind === "condition")
      configure(next ? { kind, rule: next } : null, typing);
  }
  return (
    <>
      {kind === "hook" && (
        <>
          <Choice
            label={gt("When to run")}
            value={hook.on}
            disabled={readOnly || connected}
            options={labels.event}
            change={(on) => configure({ ...hook, on })}
          />
          <p className="text-xs text-muted-foreground">
            {connected
              ? gt("Disconnect this hook to register it for an event.")
              : studioEvent(step)
                ? gt("Runs only inside this workflow. No connections needed.")
                : gt("Connect this hook in the flow or choose an event.")}
          </p>
          <Choice
            label={gt("Action")}
            value={hook.action}
            disabled={readOnly}
            options={labels.action}
            change={(action) => configure({ ...hook, action })}
          />
        </>
      )}
      {kind !== "condition" && (
        <Choice
          label={kind === "hook" ? gt("Run if") : gt("Check with")}
          value={rule ? "rule" : "default"}
          disabled={readOnly}
          options={{
            default: kind === "hook" ? gt("Always") : gt("Agent verification"),
            rule: gt("Text rule"),
          }}
          change={(value) =>
            changeRule(
              value === "rule" ? { field: "result", operator: "contains", value: "" } : undefined,
            )
          }
        />
      )}
      {rule && (
        <div className="grid gap-3 rounded-lg border bg-muted/30 p-3">
          <Choice
            label={gt("Compare")}
            value={rule.field}
            disabled={readOnly}
            options={labels.field}
            change={(field) => changeRule({ ...rule, field })}
          />
          <Choice
            label={gt("Operator")}
            value={rule.operator}
            disabled={readOnly}
            options={labels.operator}
            change={(operator) => changeRule({ ...rule, operator })}
          />
          {rule.operator !== "empty" && rule.operator !== "present" && (
            <label className="grid gap-1.5 text-xs text-muted-foreground">
              {gt("Value")}
              <Input
                aria-label={gt("Value")}
                value={rule.value}
                maxLength={4000}
                readOnly={readOnly}
                onFocus={() => {
                  token.current = Symbol();
                }}
                onChange={(event) => changeRule({ ...rule, value: event.target.value }, true)}
              />
              <span>{gt("Ignores capitalization and surrounding spaces.")}</span>
            </label>
          )}
        </div>
      )}
    </>
  );
}

function useStudioIssueMessage() {
  const gt = useGT();
  return (code: StudioIssue["code"]): string => {
    switch (code) {
      case "empty":
        return gt("Add a step to run.");
      case "entry":
        return gt("Choose one starting step or use triggers for different events.");
      case "trigger":
        return gt("Connect this trigger to its first step.");
      case "disconnected":
        return gt("Connect this step to a starting path.");
      case "loop":
        return gt("Add a human approval to each loop.");
      case "branch":
        return gt("Connect both outcomes.");
      case "labels":
        return gt("Choose distinct labels of up to 120 characters.");
      case "instruction":
        return gt("Add instructions or content.");
      case "rule":
        return gt("Enter a comparison value.");
      case "target":
        return gt("Attach this guidance to an agent or process.");
      case "hook":
        return gt("Disconnect this event hook or choose When reached.");
      case "length":
        return gt("Enter a name of up to 256 characters.");
      case "automation":
        return gt("Use one automatic trigger per workflow.");
    }
  };
}

export function StudioReadiness({
  graph,
  processes,
  models,
  inspect,
}: {
  graph: Graph;
  processes: StudioProcesses;
  models: StudioModels | undefined;
  inspect: (id: string) => void;
}) {
  const gt = useGT();
  const explain = useStudioIssueMessage();
  const [open, setOpen] = useState(false);
  const issues = open ? analyzeStudioGraph(graph).issues : [];
  const missing = open
    ? graph.nodes.filter((n) => {
        const settings = n.settings;
        return (
          settings?.kind === "process" &&
          !processes.items.some(
            (item) =>
              item.id === settings.workflowId && !item.archived && item.id !== processes.current,
          )
        );
      })
    : [];
  const unavailable =
    open && models ? graph.nodes.filter((n) => missingModel(models.steps, studioStepModel(n))) : [];
  const label = gt("Check workflow");
  return (
    <>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label={label}
        title={label}
        onClick={() => setOpen(true)}
      >
        <ListChecksIcon />
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>{label}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="grid gap-2">
              {issues.length + missing.length + unavailable.length === 0 && (
                <p className="text-sm">
                  {gt(
                    "The routes on this canvas are valid. Linked files and nested workflows are checked before a run.",
                  )}
                </p>
              )}
              {[
                ...issues.map(({ node, code }) => ({ node, message: explain(code) })),
                ...missing.map((node) => ({
                  node,
                  message: gt("Choose an active workflow in this project."),
                })),
                ...unavailable.map((node) => ({
                  node,
                  message: gt(
                    "This model’s provider is unavailable here. Enable it or choose another model before running.",
                  ),
                })),
              ].map(({ node, message }) => (
                <button
                  type="button"
                  key={`${node?.id}-${message}`}
                  disabled={!node}
                  className="flex items-start gap-2 rounded-lg border p-3 text-left text-sm enabled:hover:bg-accent"
                  onClick={() => {
                    if (node) {
                      setOpen(false);
                      inspect(node.id);
                    }
                  }}
                >
                  <TriangleAlertIcon className="size-4 shrink-0 text-warning-foreground" />
                  <span className="min-w-0 wrap-anywhere">
                    {node && <strong className="block truncate">{node.name}</strong>}
                    {message}
                  </span>
                </button>
              ))}
            </div>
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </>
  );
}
