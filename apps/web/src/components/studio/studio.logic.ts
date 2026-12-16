import {
  isStudioSourcePath,
  studioResource as isResource,
  studioAccepts as accepts,
  studioOutputs as outputs,
  studioNodeKinds as nodeKinds,
  type StudioGraph as Graph,
} from "@t3tools/contracts";
import { studioEvent } from "@t3tools/shared/studio";
import { randomUUID } from "~/lib/utils";

export { isResource, accepts, outputs, nodeKinds, type Graph };

export type StudioSearch = {
  workflow?: string | undefined;
  env?: string | undefined;
  project?: string | undefined;
  choose?: boolean | undefined;
  run?: string | undefined;
};
export function resolveTarget<T extends { environmentId: string; id: string }>(
  projects: readonly T[],
  search: StudioSearch,
) {
  if (search.env === undefined && search.project === undefined)
    return search.workflow === undefined && projects.length === 1 ? (projects[0] ?? null) : null;
  return projects.find((p) => p.environmentId === search.env && p.id === search.project) ?? null;
}
export type Step = Graph["nodes"][number];
export type Kind = Step["kind"];
export type Point = Step["position"];
export type Fields = Pick<Step, "name" | "text" | "detail" | "first" | "second">;
export type Link = Graph["links"][number];
export type Port = Link["port"];
export type History = {
  past: Graph[];
  present: Graph;
  future: Graph[];
  token?: symbol | undefined;
};
export const emptyHistory: History = { past: [], present: { nodes: [], links: [] }, future: [] };
export function createNode(kind: Kind, name: string, position: Point): Step {
  return { kind, id: randomUUID(), position, name, text: "", detail: "", first: "", second: "" };
}
export type Edit =
  | { type: "proposal"; base: Graph; graph: Graph }
  | { type: "add"; node: Step }
  | { type: "update"; id: string; fields: Partial<Fields>; token?: symbol }
  | { type: "configure"; id: string; settings: Step["settings"] | null; token?: symbol }
  | { type: "source"; id: string; path: string | null; name: string }
  | { type: "move"; id: string; position: Point }
  | { type: "remove"; id: string }
  | { type: "connect"; link: Link; replace?: boolean }
  | { type: "disconnect"; link: Link }
  | { type: "reset" | "undo" | "redo" };
type Result = { history: History; issue?: "invalid" | "duplicate" | "replace"; occupied?: Link };
export function edit(history: History, action: Edit): Result {
  const { past, present, future } = history;
  const { nodes, links } = present;
  function commit(next: Graph, token?: symbol): Result {
    return {
      history: {
        past: token && token === history.token ? past : [...past.slice(-49), present],
        present: next,
        future: [],
        token,
      },
    };
  }
  switch (action.type) {
    case "undo": {
      const previous = past.at(-1);
      return previous
        ? { history: { past: past.slice(0, -1), present: previous, future: [present, ...future] } }
        : { history };
    }
    case "redo": {
      const next = future[0];
      return next
        ? { history: { past: [...past, present], present: next, future: future.slice(1) } }
        : { history };
    }
    case "proposal":
      return action.base === present && action.graph !== present
        ? commit(action.graph)
        : { history };
    case "reset":
      return nodes.length ? commit(emptyHistory.present) : { history };
    case "add":
      return commit({ nodes: [...nodes, action.node], links });
    case "configure": {
      const current = nodes.find((n) => n.id === action.id);
      if (!current || (action.settings && action.settings.kind !== current.kind))
        return { history, issue: "invalid" };
      const { settings: _settings, ...draft } = current;
      const next = action.settings ? { ...draft, settings: action.settings } : draft;
      return commit({ nodes: nodes.map((n) => (n === current ? next : n)), links }, action.token);
    }
    case "source": {
      const step = nodes.find((node) => node.id === action.id);
      if (
        !step ||
        !isResource(step.kind) ||
        (action.path !== null && !isStudioSourcePath(step.kind, action.path))
      )
        return { history, issue: "invalid" };
      const { sourcePath, ...draft } = step;
      if ((sourcePath ?? null) === action.path) return { history };
      const next =
        action.path === null ? draft : { ...draft, name: action.name, sourcePath: action.path };
      return commit({ nodes: nodes.map((node) => (node === step ? next : node)), links });
    }
    case "move":
    case "update": {
      const current = nodes.find((n) => n.id === action.id);
      if (!current) return { history };
      if (
        action.type === "move" &&
        current.position.x === action.position.x &&
        current.position.y === action.position.y
      )
        return { history };
      const patch = action.type === "move" ? { position: action.position } : action.fields;
      return commit(
        { nodes: nodes.map((n) => (n === current ? { ...n, ...patch } : n)), links },
        action.type === "update" ? action.token : undefined,
      );
    }
    case "remove":
      return commit({
        nodes: nodes.filter((n) => n.id !== action.id),
        links: links.filter((l) => l.from !== action.id && l.to !== action.id),
      });
    case "disconnect":
      return commit({ nodes, links: links.filter((l) => l !== action.link) });
    case "connect": {
      const { link } = action;
      const source = nodes.find((n) => n.id === link.from),
        target = nodes.find((n) => n.id === link.to);
      if (
        !source ||
        !target ||
        source === target ||
        studioEvent(source) ||
        studioEvent(target) ||
        !outputs(source.kind).includes(link.port) ||
        !accepts(target.kind, link.port)
      )
        return { history, issue: "invalid" };
      const occupied = links.find(
        (l) =>
          l.from === link.from &&
          l.port === link.port &&
          (l.port !== "guidance" || l.to === link.to),
      );
      if (occupied?.to === link.to)
        return link.port === "guidance" ? { history, issue: "duplicate" } : { history };
      if (occupied && !action.replace) return { history, issue: "replace", occupied };
      return commit({ nodes, links: [...links.filter((l) => l !== occupied), link] });
    }
  }
}

export function sourceName(path: string) {
  const parts = path.split("/");
  const file = parts.at(-1)!;
  return file.toLowerCase() === "skill.md" ? (parts.at(-2) ?? file) : file;
}
