import { expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";
import { StudioGraph, studioNodeKinds } from "./studio.ts";

const decodeGraph = Schema.decodeSync(StudioGraph);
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

it("keeps project-relative Markdown sources only on matching resource nodes", () => {
  const graph = (kind: string, sourcePath: string) => ({
    nodes: [
      {
        id: "n",
        kind,
        sourcePath,
        name: "Guide",
        text: "",
        detail: "",
        first: "",
        second: "",
        position: { x: 0, y: 0 },
      },
    ],
    links: [],
  });
  const codec = Schema.fromJsonString(StudioGraph);
  for (const linked of [
    graph("skill", ".agents/skills/review/SKILL.md"),
    graph("instructions", "apps/web/AGENTS.md"),
  ]) {
    expect(Schema.decodeSync(codec)(JSON.stringify(linked))).toEqual(linked);
  }
  for (const path of [
    "../AGENTS.md",
    "/etc/guide.md",
    "C:/guide.md",
    "a/../guide.md",
    "a\\guide.md",
    "a//guide.md",
    "file.txt",
    "SKILL.md",
  ]) {
    expect(valid(graph("instructions", path))).toBe(false);
  }
  expect(valid(graph("agent", "AGENTS.md"))).toBe(false);
  expect(valid(graph("skill", "AGENTS.md"))).toBe(false);
});

it("round trips executable node settings and rejects mismatched or unrecognized actions", () => {
  const step = {
    id: "check",
    kind: "hook",
    name: "Verify",
    text: "",
    detail: "",
    first: "",
    second: "",
    position: { x: 0, y: 0 },
  };
  const graph = (settings: unknown) => ({ nodes: [{ ...step, settings }], links: [] });
  const hook = {
    kind: "hook",
    on: "answered",
    action: "note",
    rule: { field: "decision", operator: "equals", value: "Ship" },
  };
  expect(decodeGraph(graph(hook))).toEqual(graph(hook));
  expect(valid(graph({ ...hook, action: "shell" }))).toBe(false);
  expect(valid(graph({ ...hook, on: "toolcall" }))).toBe(false);
  expect(valid(graph({ kind: "process", workflowId: "other" }))).toBe(false);
  expect(valid(graph({ ...hook, rule: { ...hook.rule, operator: "javascript" } }))).toBe(false);
});
