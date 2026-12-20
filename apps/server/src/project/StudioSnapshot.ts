import {
  EnvironmentId,
  StudioBatchRef,
  StudioGraph,
  OrchestrationMessageContext,
  ChatAttachment,
  ModelSelection,
  ProviderInteractionMode,
  RuntimeMode,
  StudioRunError,
  StudioRunView,
  studioStepModel,
  type StudioDocument,
  type StudioStartInput,
} from "@t3tools/contracts";
import { analyzeStudioGraph, type StudioEntry, type StudioIssue } from "@t3tools/shared/studio";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

const StudioSnapshot = Schema.Struct({
  ...StudioRunView.fields,
  batch: Schema.optionalKey(
    Schema.Struct({
      ...StudioBatchRef.fields,
      workspaceRoot: Schema.String,
      fingerprint: Schema.String,
      sourceEnvironmentId: EnvironmentId,
    }),
  ),
  sources: Schema.Array(Schema.Struct({ path: Schema.String, contents: Schema.String })),
  launch: Schema.Struct({
    model: Schema.optionalKey(ModelSelection),
    chat: Schema.optionalKey(
      Schema.Struct({
        attachments: Schema.Array(ChatAttachment),
        context: Schema.optional(OrchestrationMessageContext),
        freshContext: Schema.optional(Schema.Boolean),
      }),
    ),
    runtimeMode: RuntimeMode,
    interactionMode: ProviderInteractionMode,
    worktreePath: Schema.optionalKey(Schema.String),
  }),
});
export type StudioSnapshot = typeof StudioSnapshot.Type;
const encodeGraph = Schema.encodeEffect(Schema.fromJsonString(StudioGraph));
const codec = Schema.fromJsonString(StudioSnapshot);
const decode = Schema.decodeEffect(codec);
export const encodeSnapshot = Schema.encodeEffect(codec);
export const unavailable = (message: string) => new StudioRunError({ message });
const explanations: Record<StudioIssue["code"], string> = {
  empty: "Add a step to run.",
  entry: "Choose one start per event.",
  trigger: "Connect the trigger.",
  disconnected: "Connect the step to a starting path.",
  loop: "Each loop needs a human approval.",
  branch: "Connect both outcomes.",
  labels: "Use two distinct short labels.",
  instruction: "Add instructions or content.",
  rule: "Enter a comparison value.",
  target: "Attach the guidance to an agent or process.",
  hook: "An event hook must be disconnected.",
  length: "Use a name of 1 to 256 characters.",
  automation: "Use one automatic trigger per workflow.",
};

export const readStudioSnapshot = Effect.fn("StudioSnapshot.read")(function* (
  sql: SqlClient.SqlClient,
  snapshotId: string,
) {
  const [row] = yield* sql<{
    snapshot_json: string;
  }>`SELECT snapshot_json FROM studio_run_inputs WHERE snapshot_id=${snapshotId}`;
  if (!row) return yield* unavailable("The run snapshot is unavailable.");
  return yield* decode(row.snapshot_json);
});

/** Names the first agent step whose chosen model cannot run here. A run never swaps it out. */
export function unavailableStepModel(
  documents: readonly StudioDocument[],
  usable: (model: ModelSelection) => boolean,
) {
  for (const doc of documents)
    for (const node of doc.graph.nodes) {
      const model = studioStepModel(node);
      if (model && !usable(model))
        return [
          doc.name,
          node.name,
          model.model + " is unavailable. Enable its provider or choose another model.",
        ].join(" · ");
    }
}

type Resolver = {
  get: (id: string) => Effect.Effect<StudioDocument | null, StudioRunError>;
  read: (path: string) => Effect.Effect<string, StudioRunError>;
};
export const resolveStudioGraph = Effect.fn("StudioSnapshot.resolve")(function* (
  input: StudioStartInput,
  resolver: Resolver,
  entry: StudioEntry = input.threadId ? "chat" : "manual",
) {
  const documents: StudioDocument[] = [];
  const sources = new Map<string, string>();
  const active = new Set<string>();
  const heights = new Map<string, number>();
  let total = 0;
  const visit = Effect.fn("StudioSnapshot.visit")(function* (
    id: string,
    entry: StudioEntry,
  ): Effect.fn.Return<number, StudioRunError> {
    if (active.has(id))
      return yield* unavailable("A process links back to itself. Remove the circular link.");
    const cached = heights.get(id);
    if (active.size + (cached ?? 1) > 8 || (cached === undefined && documents.length >= 32))
      return yield* unavailable("Use at most eight levels and 32 workflows in a run.");
    if (cached !== undefined) return cached;
    const doc = yield* resolver.get(id);
    if (!doc || doc.archived)
      return yield* unavailable(
        "A selected workflow is missing or archived. Choose another workflow.",
      );
    if (id === input.id && doc.revision !== input.revision)
      return yield* unavailable("The workflow changed. Reload it before starting.");
    const plan = analyzeStudioGraph(doc.graph);
    const issue = plan.issues[0];
    if (issue)
      return yield* unavailable(
        [doc.name, issue.node?.name, explanations[issue.code]].filter(Boolean).join(" · "),
      );
    if (!plan.entries[entry])
      return yield* unavailable(doc.name + " has no matching start trigger for " + entry + ".");
    total += Buffer.byteLength(
      yield* encodeGraph(doc.graph).pipe(
        Effect.mapError(() => unavailable("The saved graph is invalid.")),
      ),
    );
    if (total > 2 * 1024 * 1024)
      return yield* unavailable("The combined workflow is too large to run.");
    documents.push(doc);
    active.add(id);
    let height = 1;
    for (const node of doc.graph.nodes) {
      if (node.settings?.kind === "process") {
        const childHeight = yield* visit(node.settings.workflowId, "process");
        height = Math.max(height, childHeight + 1);
      }
      if (node.sourcePath && !sources.has(node.sourcePath)) {
        const contents = yield* resolver.read(node.sourcePath);
        if (!contents.trim())
          return yield* unavailable("The linked file is empty · " + node.sourcePath);
        total += Buffer.byteLength(contents);
        if (total > 2 * 1024 * 1024)
          return yield* unavailable("The combined workflow and guidance are too large to run.");
        sources.set(node.sourcePath, contents);
      }
    }
    active.delete(id);
    heights.set(id, height);
    return height;
  });
  yield* visit(input.id, entry);
  return {
    request: input.request,
    documents,
    sources: Array.from(sources, ([path, contents]) => ({ path, contents })),
  };
});
