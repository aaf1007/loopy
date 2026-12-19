import {
  StudioGraph,
  StudioSettings,
  studioStepAutomation,
  studioStepModel,
  type StudioProposal,
  type StudioSummary,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { isResource, type Graph, type Link, type Step, type Point } from "./studio.logic";

const validGraph = Schema.is(StudioGraph);
export const sameSettings = Schema.toEquivalence(Schema.UndefinedOr(StudioSettings));
type ProcessLibrary = { items: readonly StudioSummary[]; current: string };
const key = (link: Link) => `${link.from}/${link.port}/${link.to}`;
const sameFields = (a: Step, b: StudioProposal["upsert"][number]) =>
  a.name === b.name &&
  a.text === b.text &&
  a.detail === b.detail &&
  a.first === b.first &&
  a.second === b.second;

export function graphChanges(before: Graph, after: Graph) {
  const previous = new Map(before.nodes.map((node) => [node.id, node]));
  const current = new Set(after.nodes.map((node) => node.id));
  const oldLinks = new Set(before.links.map(key));
  const newLinks = new Set(after.links.map(key));
  return {
    added: after.nodes.filter((node) => !previous.has(node.id)),
    updated: after.nodes.filter((node) => {
      const old = previous.get(node.id);
      return old && (!sameFields(old, node) || !sameSettings(old.settings, node.settings));
    }),
    removed: before.nodes.filter((node) => !current.has(node.id)),
    connected: after.links.filter((link) => !oldLinks.has(key(link))),
    disconnected: before.links.filter((link) => !newLinks.has(key(link))),
  };
}

function placeNodes(
  existing: Step[],
  added: StudioProposal["upsert"],
  links: Graph["links"],
): Step[] {
  const positions = new Map(existing.map((node) => [node.id, node.position]));
  const row = 164;
  const column = 308;
  function place(id: string, origin: Point) {
    // Very large but finite imported coordinates can swallow a column increment.
    let x = Number.isSafeInteger(Math.round(origin.x)) ? origin.x : 0;
    const y = Number.isSafeInteger(Math.round(origin.y)) ? origin.y : 0;
    while (
      [...positions.values()].some(
        (point) => Math.abs(x - point.x) < column && Math.abs(y - point.y) < row,
      )
    )
      x += column;
    positions.set(id, { x, y });
  }
  // Place steps below their first reachable predecessor. Revisiting an approval loop never moves a node.
  const steps = added.filter((node) => !isResource(node.kind));
  const pending = new Set(steps.map((node) => node.id));
  while (pending.size) {
    const edge = links.find(
      (link) => link.port !== "guidance" && pending.has(link.to) && positions.has(link.from),
    );
    const parent = edge && positions.get(edge.from);
    const id =
      edge?.to ??
      steps.find(
        (node) =>
          pending.has(node.id) &&
          !links.some((link) => link.to === node.id && link.port !== "guidance"),
      )?.id ??
      pending.values().next().value!;
    place(id, parent ? { x: parent.x, y: parent.y + row } : { x: 0, y: 0 });
    pending.delete(id);
  }
  for (const node of added) {
    if (positions.has(node.id)) continue;
    const target = links.find((link) => link.from === node.id);
    const anchor = target && positions.get(target.to);
    place(node.id, { x: (anchor?.x ?? 0) - column, y: anchor?.y ?? 0 });
  }
  return added.map(({ id, kind, name, text, detail, first, second }) => ({
    id,
    kind,
    name,
    text,
    detail,
    first,
    second,
    position: positions.get(id)!,
  }));
}

export function proposeGraph(
  base: Graph,
  proposal: StudioProposal,
  { original = base, processes }: { original?: Graph; processes?: ProcessLibrary | undefined } = {},
): Graph | null {
  const changes = new Map(proposal.upsert.map((node) => [node.id, node]));
  const removed = new Set(proposal.remove);
  const disconnected = new Set(proposal.disconnect.map(key));
  if (
    changes.size !== proposal.upsert.length ||
    removed.size !== proposal.remove.length ||
    disconnected.size !== proposal.disconnect.length
  )
    return null;
  const nodes: Step[] = [];
  for (const node of base.nodes) {
    const change = changes.get(node.id);
    if (removed.has(node.id)) {
      if (change) return null;
      continue;
    }
    if (!change || (sameFields(node, change) && change.kind === node.kind)) nodes.push(node);
    else {
      if (change.kind !== node.kind || node.sourcePath) return null;
      const { name, text, detail, first, second } = change;
      nodes.push({ ...node, name, text, detail, first, second });
    }
    changes.delete(node.id);
  }
  if (nodes.length + removed.size !== base.nodes.length) return null;
  // A follow-up cannot recycle an ID removed in an earlier proposal to silently replace a linked node.
  if (original.nodes.some((n) => changes.has(n.id))) return null;
  const links = base.links.filter(
    (link) => !disconnected.delete(key(link)) && !removed.has(link.from) && !removed.has(link.to),
  );
  if (disconnected.size) return null;
  links.push(...proposal.connect);
  nodes.push(...placeNodes(nodes, [...changes.values()], links));
  const configured = new Set<string>();
  for (const { id, settings } of proposal.configure) {
    const index = nodes.findIndex((node) => node.id === id);
    const node = nodes[index];
    if (!node || node.sourcePath || configured.has(id) || (settings && settings.kind !== node.kind))
      return null;
    configured.add(id);
    // Models and automatic triggers can't be proposed, so a suggestion never clears the user's choice.
    const model = studioStepModel(node);
    const automation = studioStepAutomation(node);
    if (!settings) {
      const { settings: _previous, ...plain } = node;
      nodes[index] = model
        ? { ...plain, settings: { kind: "agent", fresh: false, model } }
        : automation
          ? { ...plain, settings: { kind: "trigger", on: "any", automation } }
          : plain;
    } else if (settings.kind === "trigger") {
      nodes[index] = { ...node, settings: automation ? { ...settings, automation } : settings };
    } else if (settings.kind === "agent") {
      nodes[index] = { ...node, settings: model ? { ...settings, model } : settings };
    } else if (settings.kind === "process") {
      const match = processes?.items.find(
        (item) =>
          item.name === settings.workflowName && !item.archived && item.id !== processes.current,
      );
      if (!match) return null;
      nodes[index] = { ...node, settings: { kind: "process", workflowId: match.id } };
    } else if (settings.kind === "hook") {
      const { rule, ...hook } = settings;
      nodes[index] = { ...node, settings: rule ? { ...hook, rule } : hook };
    } else {
      nodes[index] = { ...node, settings };
    }
  }
  // An unconfigured hook would send a prompt to an agent even for a requested note.
  if (
    [...changes.values()].some(
      (node) => node.kind === "hook" && !nodes.find((item) => item.id === node.id)?.settings,
    )
  )
    return null;
  const graph = { nodes, links };
  if (!validGraph(graph)) return null;
  return Object.values(graphChanges(base, graph)).some((items) => items.length) ? graph : base;
}
