import { expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";
import { StudioGraph, StudioProposal, studioFormat, studioNodeKinds } from "./studio.ts";

const decodeGraph = Schema.decodeUnknownSync(StudioGraph);
const readGraphJson = Schema.decodeSync(Schema.fromJsonString(StudioGraph));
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
  expect(readGraphJson(JSON.stringify(graph))).toEqual(graph);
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
  for (const linked of [
    graph("skill", ".agents/skills/review/SKILL.md"),
    graph("instructions", "apps/web/AGENTS.md"),
  ]) {
    expect(readGraphJson(JSON.stringify(linked))).toEqual(linked);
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

const readProposal = Schema.decodeUnknownSync(StudioProposal);
it("reads text-only suggestions from earlier servers and checks new execution settings", () => {
  const response = { message: "Ok", upsert: [], connect: [], disconnect: [], remove: [] };
  expect(readProposal(response).configure).toEqual([]);
  const hook = {
    id: "checkpoint",
    settings: { kind: "hook", on: "afterAgent", action: "note", rule: null },
  } as const;
  expect(readProposal({ ...response, configure: [hook] }).configure).toEqual([hook]);
  expect(() =>
    readProposal({
      ...response,
      configure: [
        { id: "bad", settings: { kind: "hook", on: "start", action: "script", rule: null } },
      ],
    }),
  ).toThrow();
});

it("keeps an agent step's model in a newer format and leaves it out of suggestions", () => {
  const step = {
    id: "review",
    kind: "agent",
    name: "Review",
    text: "",
    detail: "",
    first: "",
    second: "",
    position: { x: 0, y: 0 },
  } as const;
  const model = { instanceId: "codex", model: "gpt-5.5" };
  const graph = {
    nodes: [{ ...step, settings: { kind: "agent", fresh: true, model } }],
    links: [],
  };
  const saved = readGraphJson(JSON.stringify(graph));
  expect(saved).toEqual(graph);
  expect(studioFormat(saved)).toBe(3);
  expect(
    studioFormat(
      decodeGraph({ nodes: [{ ...step, settings: { kind: "agent", fresh: true } }], links: [] }),
    ),
  ).toBe(2);
  expect(studioFormat(decodeGraph({ nodes: [step], links: [] }))).toBe(1);

  const response = { message: "Ok", upsert: [], connect: [], disconnect: [], remove: [] };
  const configure = [{ id: "review", settings: { kind: "agent", fresh: false, model } }];
  expect(readProposal({ ...response, configure }).configure).toEqual([
    { id: "review", settings: { kind: "agent", fresh: false } },
  ]);
  // Strict structured output lists every field, so the suggestion schema must not grow one.
  expect(JSON.stringify(Schema.toJsonSchemaDocument(Schema.toType(StudioProposal)))).not.toMatch(
    /"model"/,
  );
});

it("marks a graph with an unattended trigger as format 4 and keeps it out of proposals", () => {
  const trigger = {
    id: "start",
    kind: "trigger" as const,
    name: "Start",
    text: "",
    detail: "",
    first: "",
    second: "",
    position: { x: 0, y: 0 },
  };
  const scheduled = decodeGraph({
    nodes: [
      {
        ...trigger,
        settings: {
          kind: "trigger",
          on: "any",
          automation: { type: "schedule", schedule: { type: "interval", minutes: 30 } },
        },
      },
    ],
    links: [],
  });
  expect(studioFormat(scheduled)).toBe(4);
  expect(
    studioFormat({ nodes: [{ ...trigger, settings: { kind: "trigger", on: "any" } }], links: [] }),
  ).toBe(2);
  for (const automation of [
    { type: "schedule", schedule: { type: "interval", minutes: 0 } },
    { type: "schedule", schedule: { type: "daily", time: "9:00" } },
    { type: "schedule", schedule: { type: "daily", time: "09:00", weekdays: [7] } },
    { type: "cron" },
  ])
    expect(
      valid({
        nodes: [{ ...trigger, settings: { kind: "trigger", on: "any", automation } }],
        links: [],
      }),
    ).toBe(false);
  const proposal = readProposal({
    message: "",
    upsert: [],
    configure: [
      {
        id: "start",
        settings: { kind: "trigger", on: "any", automation: { type: "webhook" } },
      },
    ],
    remove: [],
    connect: [],
    disconnect: [],
  });
  expect(proposal.configure[0]!.settings).toEqual({ kind: "trigger", on: "any" });
});
