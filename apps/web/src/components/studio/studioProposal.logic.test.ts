import type { StudioProposal } from "@t3tools/contracts";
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
  expect(proposeGraph(without, { ...empty, upsert: [{ ...plan, id: "rules" }] }, base)).toBeNull();
});
