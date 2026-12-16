import { describe, it, expect } from "vite-plus/test";
import {
  createNode,
  edit,
  emptyHistory,
  resolveTarget,
  type Graph,
  type Link,
  type History,
} from "./studio.logic";

const a = { environmentId: "local", id: "same" };
const b = { environmentId: "remote", id: "same" };
it("never guesses across environments or substitutes another project", () => {
  expect(resolveTarget([a], {})).toBe(a);
  expect(resolveTarget([a], { workflow: "same" })).toBeNull();
  expect(resolveTarget([a, b], {})).toBeNull();
  expect(resolveTarget([a, b], { env: "remote", project: "same" })).toBe(b);
  expect(resolveTarget([a], { env: "remote", project: "same" })).toBeNull();
  expect(resolveTarget([a], { project: "same" })).toBeNull();
  expect(resolveTarget([], {})).toBeNull();
});

const plan = createNode("agent", "Plan", { x: 0, y: 0 });
const gate = createNode("approval", "Review", { x: 0, y: 150 });
const build = createNode("agent", "Plan", { x: 200, y: 300 });
const skill = createNode("skill", "Evidence", { x: 300, y: 0 });
const graph: Graph = { nodes: [plan, gate, build, skill], links: [] };
const initial: History = { ...emptyHistory, present: graph };
const approve: Link = { from: gate.id, port: "first", to: build.id };
const revise: Link = { from: gate.id, port: "second", to: plan.id };
const guidance: Link = { from: skill.id, port: "guidance", to: build.id };
function connect(h: History, link: Link) {
  return edit(h, { type: "connect", link }).history;
}
describe("Studio draft", () => {
  it("preserves both branches and a revision loop through outcome label edits", () => {
    const h = connect(connect(connect(initial, approve), revise), {
      from: plan.id,
      port: "next",
      to: gate.id,
    });
    const renamed = edit(h, { type: "update", id: gate.id, fields: { first: "Ready" } }).history;
    expect(renamed.present.links).toEqual(h.present.links);
    expect(renamed.present.links).toHaveLength(3);
    expect(edit(renamed, { type: "connect", link: approve }).history).toBe(renamed);
    const link = { ...approve, to: plan.id };
    const pending = edit(renamed, { type: "connect", link });
    expect(pending.history).toBe(renamed);
    expect(pending.issue).toBe("replace");
    const replaced = edit(renamed, { type: "connect", link, replace: true }).history;
    expect(replaced.present.links).toContainEqual(link);
    expect(edit(replaced, { type: "undo" }).history.present).toBe(renamed.present);
  });
  it("rejects invalid ports, endpoints and duplicate attachments without adding undo entries", () => {
    const h = connect(initial, guidance);
    for (const link of [
      guidance,
      { ...guidance, to: gate.id },
      { ...approve, to: gate.id },
      { ...approve, to: skill.id },
      { ...approve, from: plan.id },
      { ...approve, to: "gone" },
    ]) {
      const result = edit(h, { type: "connect", link });
      expect(result.issue).toBeTruthy();
      expect(result.history).toBe(h);
    }
  });
  it("restores a deletion with incident links and preserves other references to the skill", () => {
    const shared = { ...guidance, to: plan.id };
    const h = connect(connect(connect(initial, guidance), shared), approve);
    const deleted = edit(h, { type: "remove", id: build.id }).history;
    expect(deleted.present.links).toEqual([shared]);
    expect(edit(deleted, { type: "undo" }).history.present).toBe(h.present);
    const reset = edit(deleted, { type: "reset" }).history;
    expect(edit(reset, { type: "undo" }).history.present).toBe(deleted.present);
  });
  it("groups a field edit, treats a move as one change and discards redo after another edit", () => {
    let h = connect(initial, approve);
    const token = Symbol();
    for (const name of ["a", "ab", "abc"])
      h = edit(h, { type: "update", id: plan.id, fields: { name }, token }).history;
    expect(h.past).toHaveLength(2);
    const moved = edit(h, { type: "move", id: plan.id, position: { x: 14, y: 12 } }).history;
    const undo = edit(moved, { type: "undo" }).history;
    expect(undo.present).toBe(h.present);
    expect(edit(undo, { type: "redo" }).history.present).toBe(moved.present);
    const copy = { ...plan, id: "copy" };
    const added = edit(undo, { type: "add", node: copy }).history;
    expect(added.future).toHaveLength(0);
    expect(added.present.links).toEqual([approve]);
    expect(edit(undo, { type: "undo" }).history.present.nodes[0]?.name).toBe("Plan");
  });
  it("bounds retained snapshots and leaves an independent draft untouched", () => {
    let h = initial;
    for (let x = 1; x <= 60; x++)
      h = edit(h, { type: "move", id: plan.id, position: { x, y: 0 } }).history;
    expect(h.past).toHaveLength(50);
    expect(initial.present.nodes[0]?.position.x).toBe(0);
    expect(emptyHistory.present.nodes).toHaveLength(0);
  });
});

it("links and unlinks a file without replacing draft guidance or losing routes", () => {
  const node = { ...skill, text: "Local notes", detail: "My label" };
  const links = [{ from: skill.id, port: "guidance" as const, to: build.id }];
  const draft = { ...emptyHistory, present: { nodes: [node, build], links } };
  const action = {
    type: "source" as const,
    id: skill.id,
    path: ".agents/skills/verify/SKILL.md",
    name: skill.name,
  };
  const linked = edit(draft, action).history;
  expect(linked.present.nodes[0]).toEqual({ ...node, sourcePath: action.path });
  expect(linked.present.links).toEqual(links);
  const unlinked = edit(linked, { ...action, path: null }).history;
  expect(unlinked.present).toEqual(draft.present);
  expect(edit(unlinked, { type: "undo" }).history.present).toEqual(linked.present);
  expect(edit(linked, { ...action, id: build.id }).history).toBe(linked);
});

it("groups rule edits and undoes an event registration without detaching the current node", () => {
  const hook = createNode("hook", "Audit", { x: 0, y: 0 });
  const before = edit(initial, { type: "add", node: hook }).history;
  const token = Symbol();
  function register(history: History, value: string) {
    return edit(history, {
      type: "configure",
      id: hook.id,
      token,
      settings: {
        kind: "hook",
        on: "answered",
        action: "note",
        rule: { field: "decision", operator: "equals", value },
      },
    }).history;
  }
  const changed = register(register(before, "S"), "Ship");
  expect(
    edit(changed, { type: "connect", link: { from: plan.id, to: hook.id, port: "next" } }).issue,
  ).toBe("invalid");
  expect(edit(changed, { type: "undo" }).history.present).toEqual(before.present);
});
