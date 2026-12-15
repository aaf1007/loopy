import * as Schema from "effect/Schema";
import { NonNegativeInt, PositiveInt, ProjectId, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const studioNodeKinds = [
  "trigger",
  "agent",
  "approval",
  "process",
  "hook",
  "condition",
  "validation",
  "stop",
  "skill",
  "instructions",
] as const;
type Kind = (typeof studioNodeKinds)[number];
const Port = Schema.Literals(["next", "first", "second", "guidance"]);
type Port = typeof Port.Type;
export function studioResource(k: Kind) {
  return k === "skill" || k === "instructions";
}
export function studioOutputs(k: Kind): Port[] {
  if (studioResource(k)) return ["guidance"];
  if (k === "approval" || k === "condition") return ["first", "second"];
  return k === "stop" ? [] : ["next"];
}
export function studioAccepts(k: Kind, port: Port) {
  return port === "guidance"
    ? k === "agent" || k === "process"
    : k !== "trigger" && !studioResource(k);
}

export function isStudioSourcePath(kind: Kind, path: string): boolean {
  if (!studioResource(kind) || path.length > 512 || /[\\:\p{Cc}]/u.test(path)) return false;
  const parts = path.split("/");
  if (parts.some((part) => !part || part === "." || part === ".." || part.trim() !== part))
    return false;
  const file = parts.at(-1)?.toLowerCase();
  return kind === "skill"
    ? file === "skill.md"
    : file !== "skill.md" && path.toLowerCase().endsWith(".md");
}

const Id = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,128}$/));
const Text = Schema.String.check(Schema.isMaxLength(100_000));
const Node = Schema.Struct({
  id: Id,
  kind: Schema.Literals(studioNodeKinds),
  position: Schema.Struct({ x: Schema.Finite, y: Schema.Finite }),
  name: Text,
  text: Text,
  detail: Text,
  first: Text,
  second: Text,
  sourcePath: Schema.optionalKey(Schema.String),
}).check(
  Schema.makeFilter(
    ({ kind, sourcePath }) => sourcePath === undefined || isStudioSourcePath(kind, sourcePath),
  ),
);
const Link = Schema.Struct({ from: Id, to: Id, port: Port });
export const StudioGraph = Schema.Struct({
  nodes: Schema.Array(Node).check(Schema.isMaxLength(2000)),
  links: Schema.Array(Link).check(Schema.isMaxLength(8000)),
}).check(
  Schema.makeFilter(({ nodes, links }) => {
    const kinds = new Map(nodes.map((n) => [n.id, n.kind]));
    if (kinds.size !== nodes.length) return false;
    const used = new Set<string>();
    for (const { from, port, to } of links) {
      const source = kinds.get(from),
        target = kinds.get(to);
      if (
        !source ||
        !target ||
        from === to ||
        !studioOutputs(source).includes(port) ||
        !studioAccepts(target, port)
      )
        return false;
      const key = port === "guidance" ? `${from}/${port}/${to}` : `${from}/${port}`;
      if (used.has(key)) return false;
      used.add(key);
    }
    return true;
  }),
);
export type StudioGraph = typeof StudioGraph.Type;
const Name = TrimmedNonEmptyString.check(Schema.isMaxLength(120));
export const StudioSummary = Schema.Struct({
  id: Id,
  name: Name,
  revision: PositiveInt,
  archived: Schema.Boolean,
  updatedAt: NonNegativeInt,
});
export type StudioSummary = typeof StudioSummary.Type;
export const StudioDocument = Schema.Struct({
  ...StudioSummary.fields,
  format: Schema.Literal(1),
  graph: StudioGraph,
});
export type StudioDocument = typeof StudioDocument.Type;
export const StudioListInput = Schema.Struct({
  projectId: ProjectId,
  after: Schema.optionalKey(Id),
});
export const StudioGetInput = Schema.Struct({ projectId: ProjectId, id: Id });
export const StudioWriteInput = Schema.Struct({
  ...StudioGetInput.fields,
  revision: NonNegativeInt,
  name: Name,
  change: Schema.Union([
    Schema.Struct({ type: Schema.Literal("save"), format: Schema.Literal(1), graph: StudioGraph }),
    Schema.Struct({ type: Schema.Literals(["archive", "restore"]) }),
  ]),
});
export type StudioWriteInput = typeof StudioWriteInput.Type;
export const StudioWriteResult = Schema.Union([
  Schema.Struct({ status: Schema.Literal("saved"), summary: StudioSummary }),
  Schema.Struct({ status: Schema.Literals(["conflict", "nameTaken", "unavailable", "invalid"]) }),
]);
export type StudioWriteResult = typeof StudioWriteResult.Type;
export class StudioStorageError extends Schema.TaggedError<StudioStorageError>()(
  "StudioStorageError",
  {
    message: Schema.String,
  },
) {}

export const studioContextLimit = 48_000;
const Message = Schema.String.check(Schema.isMaxLength(4000));
export const StudioAskInput = Schema.Struct({
  projectId: ProjectId,
  graph: StudioGraph,
  focus: Schema.NullOr(Id),
  history: Schema.Array(Schema.Struct({ question: Message, answer: Message })).check(
    Schema.isMaxLength(6),
  ),
  question: Message.check(Schema.isMinLength(1)),
});
export type StudioAskInput = typeof StudioAskInput.Type;

// Positions and source links are owned by the editor, never by model output.
const { id, kind, name, text, detail, first, second } = Node.fields;
export const StudioProposal = Schema.Struct({
  message: Message,
  upsert: Schema.Array(Schema.Struct({ id, kind, name, text, detail, first, second })).check(
    Schema.isMaxLength(100),
  ),
  remove: Schema.Array(Id).check(Schema.isMaxLength(100)),
  connect: Schema.Array(Link).check(Schema.isMaxLength(400)),
  disconnect: Schema.Array(Link).check(Schema.isMaxLength(400)),
});
export type StudioProposal = typeof StudioProposal.Type;
export class StudioAgentError extends Schema.TaggedError<StudioAgentError>()("StudioAgentError", {
  message: Schema.String,
}) {}
