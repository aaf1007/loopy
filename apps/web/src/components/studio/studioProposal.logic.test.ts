import { ProviderInstanceId, type StudioProposal } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { createNode, edit, emptyHistory, type Graph } from "./studio.logic";
import { proposeGraph, graphChanges } from "./studioProposal.logic";

const plan = { ...createNode("agent", "Draft spec", { x: 10, y: 30 }), id: "plan" };
const gate = { ...createNode("approval", "Review", { x: 0, y: 0 }), id: "gate" };
const rules = {
  ...createNode("instructions", "Rules", { x: -300, y: 30 }),
  id: "rules",
  sourcePath: "AGENTS.md",
};
const base: Graph = {
  nodes: [plan, rules],
  links: [{ from: "rules", to: "plan", port: "guidance" }],
};
const empty: StudioProposal = {
  message: "Ok",
  upsert: [],
  configure: [],
  remove: [],
  connect: [],
  disconnect: [],
};

it("previews a review loop, preserves linked files and commits only the reviewed snapshot in one undo", () => {
  const graph = proposeGraph(base, {
    ...empty,
    upsert: [{ ...plan, name: "Write spec" }, gate],
    connect: [
      { from: "plan", to: "gate", port: "next" },
      { from: "gate", to: "plan", port: "second" },
    ],
  })!;
  expect(graph.nodes[0]).toEqual({ ...plan, name: "Write spec" });
  expect(graph.nodes[1]).toBe(rules);
  expect(graph.nodes[2]!.position.y).toBeGreaterThan(plan.position.y);
  expect(graphChanges(base, graph)).toMatchObject({
    added: [{ id: "gate" }],
    updated: [{ id: "plan" }],
    removed: [],
    disconnected: [],
  });
  const current = { ...emptyHistory, present: base };
  const apply = { type: "proposal", base, graph } as const;
  const changed = edit(current, { type: "remove", id: "rules" }).history;
  expect(edit(changed, apply).history).toBe(changed);
  const accepted = edit(current, apply).history;
  expect(accepted.present).toBe(graph);
  expect(edit(accepted, { type: "undo" }).history.present).toBe(base);
});

it("rejects invalid edits atomically and exposes implicit route deletions", () => {
  for (const patch of [
    { upsert: [gate, gate] },
    { upsert: [{ ...rules, text: "overwrite" }] },
    { remove: ["missing"] },
    { connect: [{ from: "missing", to: "plan", port: "next" }] },
    { upsert: [gate], connect: [{ from: "rules", to: "gate", port: "guidance" }] },
    { upsert: [{ ...plan, kind: "approval" }] },
    { upsert: [gate], remove: ["gate"] },
  ] satisfies Partial<StudioProposal>[])
    expect(proposeGraph(base, { ...empty, ...patch })).toBeNull();
  const graph = proposeGraph(base, { ...empty, remove: ["plan"] })!;
  expect(graphChanges(base, graph)).toMatchObject({ removed: [plan], disconnected: base.links });
  expect(proposeGraph(base, empty)).toBe(base);
});

it("prevents a follow-up from reusing a removed file node ID and silently losing the link", () => {
  const without = proposeGraph(base, { ...empty, remove: ["rules"] })!;
  expect(
    proposeGraph(without, { ...empty, upsert: [{ ...plan, id: "rules" }] }, { original: base }),
  ).toBeNull();
});

it("previews settings-only edits, persists settings on text edits, and allows an explicit reset", () => {
  const agent = { kind: "agent", fresh: true } as const;
  const graph = proposeGraph(base, { ...empty, configure: [{ id: plan.id, settings: agent }] })!;
  expect(graph.nodes[0]?.settings).toEqual(agent);
  expect(graphChanges(base, graph).updated).toEqual([graph.nodes[0]]);
  const changed = proposeGraph(graph, { ...empty, upsert: [{ ...plan, text: "Revised" }] })!;
  expect(changed.nodes[0]?.settings).toEqual(agent);
  expect(proposeGraph(graph, { ...empty, configure: [{ id: plan.id, settings: null }] })).toEqual(
    base,
  );
  expect(
    proposeGraph(base, {
      ...empty,
      configure: [{ id: plan.id, settings: { kind: "trigger", on: "chat" } }],
    }),
  ).toBeNull();
});

it("keeps the model the user chose for a step through suggested settings, edits and resets", () => {
  const model = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" };
  const chosen: Graph = {
    ...base,
    nodes: [{ ...plan, settings: { kind: "agent", fresh: false, model } }, rules],
  };
  const separate = { kind: "agent", fresh: true } as const;
  const graph = proposeGraph(chosen, {
    ...empty,
    configure: [{ id: plan.id, settings: separate }],
  })!;
  expect(graph.nodes[0]?.settings).toEqual({ ...separate, model });
  const changed = proposeGraph(graph, { ...empty, upsert: [{ ...plan, text: "Revised" }] })!;
  expect(changed.nodes[0]?.settings).toEqual({ ...separate, model });
  expect(proposeGraph(graph, { ...empty, configure: [{ id: plan.id, settings: null }] })).toEqual(
    chosen,
  );
});

it("keeps an automatic trigger through suggested trigger settings and resets", () => {
  const start = { ...createNode("trigger", "Start", { x: -200, y: 0 }), id: "start" };
  const automation = { type: "webhook" } as const;
  const chosen: Graph = {
    nodes: [{ ...start, settings: { kind: "trigger", on: "any", automation } }, plan],
    links: [{ from: "start", to: "plan", port: "next" }],
  };
  const graph = proposeGraph(chosen, {
    ...empty,
    configure: [{ id: start.id, settings: { kind: "trigger", on: "manual" } }],
  })!;
  expect(graph.nodes[0]?.settings).toEqual({ kind: "trigger", on: "manual", automation });
  expect(proposeGraph(graph, { ...empty, configure: [{ id: start.id, settings: null }] })).toEqual(
    chosen,
  );
});

it("requires a hook action and resolves linked processes by exact active name in this project", () => {
  const hook = { ...plan, id: "note", kind: "hook" as const, text: "Checkpoint" };
  const process = { ...plan, id: "process", kind: "process" as const };
  const saved = { id: "mobile", name: "Mobile QA", archived: false, revision: 2, updatedAt: 42 };
  const proposal: StudioProposal = {
    ...empty,
    upsert: [hook, process],
    configure: [
      { id: hook.id, settings: { kind: "hook", on: "afterAgent", action: "note", rule: null } },
      { id: process.id, settings: { kind: "process", workflowName: "Mobile QA" } },
    ],
  };
  const processes = { current: "current", items: [saved] };
  const applied = proposeGraph(base, proposal, { processes });
  expect(applied?.nodes.find((item) => item.id === hook.id)?.settings).toEqual({
    kind: "hook",
    on: "afterAgent",
    action: "note",
  });
  expect(applied?.nodes.find((item) => item.id === process.id)?.settings).toEqual({
    kind: "process",
    workflowId: "mobile",
  });
  expect(proposeGraph(base, { ...empty, upsert: [hook] })).toBeNull();
  expect(proposeGraph(base, proposal)).toBeNull();
  expect(
    proposeGraph(base, proposal, { processes: { ...processes, current: "mobile" } }),
  ).toBeNull();
  expect(
    proposeGraph(base, proposal, {
      processes: { ...processes, items: [{ ...saved, archived: true }] },
    }),
  ).toBeNull();
});
