import { expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";
import { StudioGraph, studioNodeKinds } from "./studio.ts";

const valid = Schema.is(StudioGraph);
it("round trips a partial graph with a loop, two outcomes and shared guidance, rejecting malformed connections", () => {
  const nodes = studioNodeKinds.map((kind) => ({
    id: kind,
    kind,
    name: kind,
    text: "Draft",
    detail: "Result",
    first: "Ready",
    second: "Again",
    position: { x: -1.5, y: 82 },
  }));
  const links = [
    { from: "approval", port: "first", to: "process" },
    { from: "approval", port: "second", to: "agent" },
    { from: "agent", port: "next", to: "approval" },
    { from: "skill", port: "guidance", to: "agent" },
    { from: "skill", port: "guidance", to: "process" },
  ];
  const graph = { nodes, links };
  const codec = Schema.fromJsonString(StudioGraph);
  expect(Schema.decodeSync(codec)(JSON.stringify(graph))).toEqual(graph);
  for (const broken of [
    { ...graph, nodes: [...nodes, nodes[0]] },
    { ...graph, nodes: nodes.map((n) => ({ ...n, position: { x: Infinity, y: 1 } })) },
    { ...graph, nodes: nodes.slice(1).filter((n) => n.id !== "agent") },
    ...[
      links[0],
      links[3],
      { from: "approval", port: "first", to: "stop" },
      { from: "trigger", port: "next", to: "skill" },
      { from: "skill", port: "guidance", to: "approval" },
      { from: "condition", port: "second", to: "condition" },
    ].map((l) => ({ nodes, links: [...links, l] })),
  ])
    expect(valid(broken)).toBe(false);
});
