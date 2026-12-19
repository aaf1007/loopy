import {
  studioResource,
  studioStepAutomation,
  type StudioAutomation,
  type StudioGraph,
  type StudioRule,
  type StudioStep,
  type StudioSettings,
} from "@t3tools/contracts";

export type StudioEvent = Exclude<Extract<StudioSettings, { kind: "hook" }>["on"], "inline">;
export type StudioEntry = "manual" | "chat" | "process" | StudioAutomation["type"];
export type StudioValues = Record<StudioRule["field"], string>;

export function studioStepLocation(name: string) {
  const match = /^(\d+ · (.+)) \[([\d./]+)\]$/s.exec(name);
  if (!match) return undefined;
  return { title: match[1]!, label: match[2]!, trail: match[3]!.split("/") };
}

export function matchesStudioRule(rule: StudioRule, values: StudioValues): boolean {
  const source = values[rule.field].trim().toLocaleLowerCase("en-US");
  const expected = rule.value.trim().toLocaleLowerCase("en-US");
  switch (rule.operator) {
    case "contains":
      return source.includes(expected);
    case "excludes":
      return !source.includes(expected);
    case "startsWith":
      return source.startsWith(expected);
    case "equals":
      return source === expected;
    case "empty":
      return !source;
    case "present":
      return !!source;
  }
}

export function studioRule(step: StudioStep): StudioRule | undefined {
  const settings = step.settings;
  if (settings && "rule" in settings) return settings.rule;
  if (step.kind === "condition") return { field: "result", operator: "contains", value: step.text };
  return undefined;
}
export function studioEvent(step: StudioStep): StudioEvent | undefined {
  return step.settings?.kind === "hook" && step.settings.on !== "inline"
    ? step.settings.on
    : undefined;
}
export function studioOutcomes(step: StudioStep): readonly [string, string] {
  return [
    step.first.trim() || (step.kind === "approval" ? "Approve" : "Yes"),
    step.second.trim() || (step.kind === "approval" ? "Revise" : "No"),
  ];
}
export function processSteps(step: StudioStep): string[] {
  return step.detail
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}
type IssueCode =
  | "empty"
  | "entry"
  | "trigger"
  | "disconnected"
  | "loop"
  | "branch"
  | "labels"
  | "instruction"
  | "rule"
  | "target"
  | "hook"
  | "length"
  | "automation";
export type StudioIssue = { code: IssueCode; node?: StudioStep };
type Route = Partial<Record<"next" | "first" | "second", StudioStep>>;

// A draft may be incomplete. Only a checked graph can choose a route or register a hook.
export function analyzeStudioGraph(graph: StudioGraph) {
  const issues: StudioIssue[] = [];
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const routes = new Map<string, Route>();
  const guidance = new Map<string, StudioStep[]>();
  const hooks = new Map<StudioEvent, StudioStep[]>();
  const incoming = new Set<string>();
  const attached = new Set<string>();
  for (const link of graph.links) {
    const source = nodes.get(link.from)!;
    const target = nodes.get(link.to)!;
    if (link.port === "guidance") {
      const list = guidance.get(link.to) ?? [];
      list.push(source);
      guidance.set(link.to, list);
      attached.add(link.from);
    } else {
      const route = routes.get(link.from) ?? {};
      route[link.port] = target;
      routes.set(link.from, route);
      incoming.add(link.to);
    }
  }
  const steps: StudioStep[] = [];
  for (const node of graph.nodes) {
    const route = routes.get(node.id);
    const rule = studioRule(node);
    if (!node.name.trim() || node.name.length > 256) issues.push({ code: "length", node });
    if (rule && rule.operator !== "empty" && rule.operator !== "present" && !rule.value.trim())
      issues.push({ code: "rule", node });
    if (studioResource(node.kind)) {
      if (!attached.has(node.id)) issues.push({ code: "target", node });
      if (!node.sourcePath && !node.text.trim()) issues.push({ code: "instruction", node });
      continue;
    }
    if (node.kind === "approval" || node.kind === "condition") {
      const [first, second] = studioOutcomes(node);
      if (first === second || first.length > 120 || second.length > 120)
        issues.push({ code: "labels", node });
      if (!route?.first || !route.second) issues.push({ code: "branch", node });
    }
    if (node.kind === "trigger" && !route?.next) issues.push({ code: "trigger", node });
    if (
      !node.text.trim() &&
      (node.kind === "agent" ||
        node.kind === "hook" ||
        (node.kind === "validation" && !rule) ||
        (node.kind === "process" && !node.settings && processSteps(node).length === 0))
    )
      issues.push({ code: "instruction", node });
    const event = studioEvent(node);
    if (event) {
      if (route || incoming.has(node.id)) issues.push({ code: "hook", node });
      const registered = hooks.get(event) ?? [];
      registered.push(node);
      hooks.set(event, registered);
    } else steps.push(node);
  }
  const roots = steps.filter((step) => !incoming.has(step.id));
  const entries: Partial<Record<StudioEntry, StudioStep>> = {};
  // One per workflow, so activating a workflow names exactly what runs unattended.
  let automation: { step: StudioStep; trigger: StudioAutomation } | undefined;
  if (!steps.length) issues.push({ code: "empty" });
  else if (!roots.length || (roots.length > 1 && roots.some((n) => n.kind !== "trigger")))
    issues.push({ code: "entry" });
  for (const node of graph.nodes) {
    const trigger = studioStepAutomation(node);
    if (!trigger) continue;
    if (automation) issues.push({ code: "automation", node });
    else automation = { step: node, trigger };
  }
  for (const start of roots) {
    const on = start.settings?.kind === "trigger" ? start.settings.on : "any";
    const trigger = studioStepAutomation(start);
    const keys: StudioEntry[] = on === "any" ? ["manual", "chat", "process"] : [on];
    if (trigger && automation?.step === start) keys.push(trigger.type);
    for (const key of keys) {
      if (entries[key]) {
        if (!issues.some((issue) => issue.code === "entry"))
          issues.push({ code: "entry", node: start });
        break;
      }
      entries[key] = start;
    }
  }
  const reachable = new Set<string>();
  const pending = [...roots];
  while (pending.length) {
    const step = pending.pop()!;
    if (reachable.has(step.id)) continue;
    reachable.add(step.id);
    pending.push(...Object.values(routes.get(step.id) ?? {}));
  }
  const detached = steps.find((step) => !reachable.has(step.id));
  if (detached && roots.length) issues.push({ code: "disconnected", node: detached });

  // Removing human decisions must leave a DAG. An exit on one branch alone cannot bound a loop.
  const counts = new Map(steps.filter((n) => n.kind !== "approval").map((n) => [n.id, 0]));
  const adjust = (id: string, delta: number) => {
    for (const target of Object.values(routes.get(id) ?? {})) {
      const count = counts.get(target.id);
      if (count === undefined) continue;
      counts.set(target.id, count + delta);
      if (count + delta === 0) pending.push(target);
    }
  };
  for (const id of counts.keys()) adjust(id, 1);
  for (const step of steps) if (counts.get(step.id) === 0) pending.push(step);
  while (pending.length) adjust(pending.pop()!.id, -1);
  const loop = steps.find((step) => (counts.get(step.id) ?? 0) > 0);
  if (loop) issues.push({ code: "loop", node: loop });
  return { issues, entries, routes, guidance, hooks, automation };
}
