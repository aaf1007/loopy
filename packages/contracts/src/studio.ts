import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  EnvironmentId,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";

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
const StudioRule = Schema.Struct({
  field: Schema.Literals(["request", "result", "decision", "feedback"]),
  operator: Schema.Literals(["contains", "excludes", "equals", "startsWith", "empty", "present"]),
  value: Schema.String.check(Schema.isMaxLength(4000)),
});
export type StudioRule = typeof StudioRule.Type;

const Query = Schema.String.check(Schema.isMaxLength(500));
const studioAutomationKinds = ["schedule", "issues", "pullRequests", "webhook"] as const;
// Times of day are the server's own, as they are for scheduled tasks and workflow triggers.
export const StudioSchedule = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("interval"),
    minutes: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 7 * 24 * 60 })),
  }),
  Schema.Struct({
    type: Schema.Literal("daily"),
    time: Schema.String.check(Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/)),
    weekdays: Schema.optionalKey(
      Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }))).check(
        Schema.isMaxLength(7),
      ),
    ),
  }),
]);
export type StudioSchedule = typeof StudioSchedule.Type;
/** What starts a run unattended. Saved with the graph, it runs only once activated. */
export const StudioAutomation = Schema.Union([
  Schema.Struct({ type: Schema.Literal("schedule"), schedule: StudioSchedule }),
  Schema.Struct({
    type: Schema.Literal("issues"),
    labels: Schema.optionalKey(
      Schema.Array(Schema.String.check(Schema.isMaxLength(100))).check(Schema.isMaxLength(20)),
    ),
    query: Schema.optionalKey(Query),
  }),
  Schema.Struct({ type: Schema.Literal("pullRequests"), query: Schema.optionalKey(Query) }),
  Schema.Struct({ type: Schema.Literal("webhook") }),
]);
export type StudioAutomation = typeof StudioAutomation.Type;
const TriggerFields = {
  kind: Schema.Literal("trigger"),
  on: Schema.Literals(["any", "manual", "chat", "process"]),
};
const TriggerSettings = Schema.Struct({
  ...TriggerFields,
  automation: Schema.optionalKey(StudioAutomation),
});
const AgentFields = { kind: Schema.Literal("agent"), fresh: Schema.Boolean };
// Like positions and source links, the model belongs to the editor and is never proposed.
const AgentSettings = Schema.Struct({ ...AgentFields, model: Schema.optionalKey(ModelSelection) });
const HookFields = {
  kind: Schema.Literal("hook"),
  on: Schema.Literals(["inline", "start", "beforeAgent", "afterAgent", "answered", "finish"]),
  action: Schema.Literals(["agent", "note"]),
};
const RuleSettings = Schema.Struct({
  kind: Schema.Literals(["condition", "validation"]),
  rule: StudioRule,
});
export const StudioSettings = Schema.Union([
  TriggerSettings,
  AgentSettings,
  Schema.Struct({ kind: Schema.Literal("process"), workflowId: Id }),
  Schema.Struct({ ...HookFields, rule: Schema.optionalKey(StudioRule) }),
  RuleSettings,
]);
export type StudioSettings = typeof StudioSettings.Type;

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
  settings: Schema.optionalKey(StudioSettings),
}).check(
  Schema.makeFilter(
    ({ kind, sourcePath, settings }) =>
      (!settings || kind === settings.kind) &&
      (sourcePath === undefined || isStudioSourcePath(kind, sourcePath)),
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
export type StudioStep = StudioGraph["nodes"][number];
export const studioStepModel = (node: StudioStep) =>
  node.settings?.kind === "agent" ? node.settings.model : undefined;
export const studioStepAutomation = (node: StudioStep) =>
  node.settings?.kind === "trigger" ? node.settings.automation : undefined;
// Each format marks graphs an earlier client would strip on its next save.
export const studioFormat = (graph: StudioGraph) =>
  graph.nodes.some(studioStepAutomation)
    ? (4 as const)
    : graph.nodes.some(studioStepModel)
      ? (3 as const)
      : graph.nodes.some((node) => node.settings)
        ? (2 as const)
        : (1 as const);
const Format = Schema.Literals([1, 2, 3, 4]);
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
  format: Format,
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
    Schema.Struct({ type: Schema.Literal("save"), format: Format, graph: StudioGraph }),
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
  /** Absent: the project's text generation model. A chosen one never falls back to another. */
  modelSelection: Schema.optionalKey(ModelSelection),
});
export type StudioAskInput = typeof StudioAskInput.Type;

// Positions and source links are owned by the editor, never by model output.
const { id, kind, name, text, detail, first, second } = Node.fields;
// Strict structured output requires every field. A null rule means an unconditional hook.
// A process name is resolved against the editor's own project library after generation.
// Unattended triggers stay the editor's, like models: a proposal keeps the one on the node.
const ProposedSettings = Schema.Union([
  Schema.Struct(TriggerFields),
  Schema.Struct(AgentFields),
  Schema.Struct({ kind: Schema.Literal("process"), workflowName: Name }),
  Schema.Struct({ ...HookFields, rule: Schema.NullOr(StudioRule) }),
  RuleSettings,
]);
export const StudioProposal = Schema.Struct({
  message: Message,
  upsert: Schema.Array(Schema.Struct({ id, kind, name, text, detail, first, second })).check(
    Schema.isMaxLength(100),
  ),
  configure: Schema.Array(Schema.Struct({ id, settings: Schema.NullOr(ProposedSettings) }))
    .check(Schema.isMaxLength(100))
    .pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  remove: Schema.Array(Id).check(Schema.isMaxLength(100)),
  connect: Schema.Array(Link).check(Schema.isMaxLength(400)),
  disconnect: Schema.Array(Link).check(Schema.isMaxLength(400)),
});
export type StudioProposal = typeof StudioProposal.Type;
export class StudioAgentError extends Schema.TaggedError<StudioAgentError>()("StudioAgentError", {
  message: Schema.String,
}) {}

export const studioWorkflowName = "Loopy Studio";
/** What started a run unattended. Absent: started by hand, or from chat when it has a thread. */
export const StudioRunTrigger = Schema.Struct({
  type: Schema.Literals(studioAutomationKinds),
  /** In words: when it was due, the issue or pull request, or the request's method. */
  detail: Schema.String.check(Schema.isMaxLength(500)),
});
export type StudioRunTrigger = typeof StudioRunTrigger.Type;
export const StudioBatchRef = Schema.Struct({
  batchId: Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9-]{1,64}$/)),
  profileName: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
  index: NonNegativeInt,
  count: PositiveInt,
  attempt: NonNegativeInt,
  target: Schema.Struct({
    environmentId: EnvironmentId,
    projectId: ProjectId,
    title: Schema.String,
    host: Schema.String,
  }),
});
export type StudioBatchRef = typeof StudioBatchRef.Type;

export const StudioRunRef = Schema.Struct({
  projectId: ProjectId,
  workflowId: Id,
  revision: PositiveInt,
  threadId: Schema.optionalKey(ThreadId),
  snapshotId: Id,
  batch: Schema.optionalKey(StudioBatchRef),
  trigger: Schema.optionalKey(StudioRunTrigger),
});
export type StudioRunRef = typeof StudioRunRef.Type;
export const StudioStartInput = Schema.Struct({
  ...StudioGetInput.fields,
  revision: PositiveInt,
  requestId: Id,
  request: TrimmedNonEmptyString.check(Schema.isMaxLength(32000)),
  threadId: Schema.optionalKey(ThreadId),
});
export type StudioStartInput = typeof StudioStartInput.Type;
export const StudioInspectInput = Schema.Struct({
  projectId: ProjectId,
  runId: TrimmedNonEmptyString,
});
export const StudioRunView = Schema.Struct({
  documents: Schema.Array(StudioDocument).check(Schema.isMinLength(1), Schema.isMaxLength(32)),
  request: Schema.String,
});
export type StudioRunView = typeof StudioRunView.Type;
export class StudioRunError extends Schema.TaggedError<StudioRunError>()("StudioRunError", {
  message: Schema.String,
}) {}

export const StudioChoice = Schema.Union([
  Schema.Struct({ type: Schema.Literals(["default", "none"]) }),
  Schema.Struct({ type: Schema.Literal("workflow"), id: Id }),
]);
export type StudioChoice = typeof StudioChoice.Type;
export const StudioPreferencesInput = Schema.Struct({
  projectId: ProjectId,
  threadId: Schema.optionalKey(ThreadId),
});
export type StudioPreferencesInput = typeof StudioPreferencesInput.Type;
export const StudioChooseInput = Schema.Struct({
  ...StudioPreferencesInput.fields,
  choice: StudioChoice,
});
export type StudioChooseInput = typeof StudioChooseInput.Type;
export const StudioPreferences = Schema.Struct({
  projectDefault: Schema.NullOr(Id),
  choice: StudioChoice,
  effective: Schema.NullOr(StudioSummary),
  hasWorkflows: Schema.Boolean,
  hasRuns: Schema.Boolean,
});
export type StudioPreferences = typeof StudioPreferences.Type;
export function selectedStudioId(prefs: Pick<StudioPreferences, "choice" | "projectDefault">) {
  return prefs.choice.type === "default"
    ? prefs.projectDefault
    : prefs.choice.type === "workflow"
      ? prefs.choice.id
      : null;
}

export const StudioBundle = Schema.Struct({
  format: Schema.Literal("loopy-studio/v1"),
  workflows: Schema.Array(Schema.Struct({ id: Id, name: Name, graph: StudioGraph })).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(32),
  ),
});
export type StudioBundle = typeof StudioBundle.Type;
export const StudioImportInput = Schema.Struct({
  projectId: ProjectId,
  requestId: Id.check(Schema.isMaxLength(100)),
  name: Name,
  bundle: StudioBundle,
});
export type StudioImportInput = typeof StudioImportInput.Type;
