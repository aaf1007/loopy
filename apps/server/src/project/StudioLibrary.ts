import {
  selectedStudioId,
  studioFormat,
  StudioBundle,
  StudioRunError,
  type StudioPreferencesInput,
  type StudioPreferences,
  type StudioChooseInput,
  type StudioSummary,
  type StudioImportInput,
  type StudioGetInput,
  type StudioGraph,
} from "@t3tools/contracts";
import { analyzeStudioGraph } from "@t3tools/shared/studio";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { unavailable } from "./StudioSnapshot.ts";
import * as StudioStorage from "./StudioStorage.ts";

const isRunError = Schema.is(StudioRunError);
const libraryFailure = (cause: unknown) =>
  isRunError(cause) ? cause : unavailable("Studio could not access this project's workflows.");
const encodeBundle = Schema.encodeEffect(Schema.fromJsonString(StudioBundle));
const validBundle = Schema.is(StudioBundle);
const maxBytes = 2 * 1024 * 1024;
type Item = StudioBundle["workflows"][number];

function linkedIds(graph: StudioGraph) {
  return graph.nodes.flatMap((node) =>
    node.settings?.kind === "process" ? [node.settings.workflowId] : [],
  );
}

function connectedBundle(items: readonly Item[]): boolean {
  const graph = new Map(items.map((item) => [item.id, item.graph]));
  if (graph.size !== items.length) return false;
  const active = new Set<string>();
  const visited = new Set<string>();
  function visit(id: string): boolean {
    if (active.has(id)) return false;
    if (visited.has(id)) return true;
    const doc = graph.get(id);
    if (!doc) return false;
    active.add(id);
    if (!linkedIds(doc).every(visit)) return false;
    active.delete(id);
    visited.add(id);
    return true;
  }
  return !!items[0] && visit(items[0].id) && visited.size === items.length;
}

export class StudioLibrary extends Context.Service<
  StudioLibrary,
  {
    readonly preferences: (
      input: StudioPreferencesInput,
    ) => Effect.Effect<StudioPreferences, StudioRunError>;
    readonly choose: (input: StudioChooseInput) => Effect.Effect<StudioPreferences, StudioRunError>;
    readonly exportBundle: (
      input: typeof StudioGetInput.Type,
    ) => Effect.Effect<StudioBundle, StudioRunError>;
    readonly importBundle: (
      input: StudioImportInput,
    ) => Effect.Effect<StudioSummary, StudioRunError>;
  }
>()("t3/project/StudioLibrary") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const storage = yield* StudioStorage.StudioStorage;

  const preferences = Effect.fn("StudioLibrary.preferences")(function* (
    input: StudioPreferencesInput,
  ) {
    const { projectId, threadId } = input;
    const [row] = yield* sql<{
      projectDefault: string | null;
      override: string | null;
      explicit: number;
      hasWorkflows: number;
      hasRuns: number;
    }>`
      SELECT d.workflow_id AS "projectDefault", t.workflow_id AS "override", t.thread_id IS NOT NULL AS "explicit",
        EXISTS(SELECT 1 FROM studio_workflows w WHERE w.project_id=p.project_id AND w.archived=0) AS "hasWorkflows",
        EXISTS(SELECT 1 FROM studio_run_inputs r WHERE r.project_id=p.project_id AND r.thread_id=${threadId ?? null}) AS "hasRuns"
      FROM projection_projects p
      LEFT JOIN studio_choices d ON d.project_id=p.project_id AND d.thread_id=''
      LEFT JOIN studio_choices t ON t.project_id=p.project_id AND t.thread_id=${threadId ?? null}
      WHERE p.project_id=${projectId} AND p.deleted_at IS NULL
    `;
    if (!row) return yield* unavailable("Project unavailable.");
    const choice: StudioPreferences["choice"] = !row.explicit
      ? { type: "default" }
      : row.override
        ? { type: "workflow", id: row.override }
        : { type: "none" };
    const prefs = {
      projectDefault: row.projectDefault,
      choice,
      hasWorkflows: !!row.hasWorkflows,
      hasRuns: !!row.hasRuns,
    };
    const id = selectedStudioId(prefs);
    if (!id) return { ...prefs, effective: null };
    const [item] = yield* sql<Omit<StudioSummary, "archived"> & { archived: number }>`
      SELECT id,name,revision,archived,updated_at AS "updatedAt" FROM studio_workflows WHERE project_id=${projectId} AND id=${id}`;
    return { ...prefs, effective: item ? { ...item, archived: !!item.archived } : null };
  }, Effect.mapError(libraryFailure));

  const choose = Effect.fn("StudioLibrary.choose")(
    function* (input: StudioChooseInput) {
      const { projectId, threadId, choice } = input;
      if (threadId) {
        const [owner] = yield* sql<{ project_id: string; deleted_at: string | null }>`
        SELECT project_id,deleted_at FROM orchestration_v2_projection_threads WHERE thread_id=${threadId}
      `;
        if (owner && (owner.project_id !== projectId || owner.deleted_at !== null))
          return yield* unavailable(
            "This conversation belongs to another project or has been deleted.",
          );
      }
      if (choice.type === "workflow") {
        const doc = yield* storage.get({ projectId, id: choice.id });
        if (!doc || doc.archived)
          return yield* unavailable("Choose an active workflow in this project.");
        const plan = analyzeStudioGraph(doc.graph);
        if (!plan.entries.chat || plan.issues.length)
          return yield* unavailable(
            "Check the workflow in Studio and make sure it can start from chat.",
          );
      }
      if (choice.type === "default" || (!threadId && choice.type === "none")) {
        yield* sql`DELETE FROM studio_choices WHERE project_id=${projectId} AND thread_id=${threadId ?? ""}`;
      } else {
        yield* sql`INSERT INTO studio_choices(project_id,thread_id,workflow_id)
        VALUES(${projectId},${threadId ?? ""},${choice.type === "workflow" ? choice.id : null})
        ON CONFLICT(project_id,thread_id) DO UPDATE SET workflow_id=excluded.workflow_id`;
      }
      return yield* preferences(input);
    },
    sql.withTransaction,
    Effect.mapError(libraryFailure),
  );

  const exportBundle = Effect.fn("StudioLibrary.export")(function* ({
    projectId,
    id,
  }: typeof StudioGetInput.Type) {
    const queue = new Set([id]);
    const workflows: Item[] = [];
    for (const workflowId of queue) {
      if (queue.size > 32)
        return yield* unavailable("A shared workflow may contain up to 32 workflows.");
      const doc = yield* storage.get({ projectId, id: workflowId });
      if (!doc || doc.archived)
        return yield* unavailable("Restore missing workflows or unlink them before exporting.");
      for (const nested of linkedIds(doc.graph)) queue.add(nested);
      workflows.push({
        id: doc.id,
        name: doc.name,
        graph: {
          ...doc.graph,
          // Linked nodes can still have a private, replaced draft behind Unlink.
          nodes: doc.graph.nodes.map((node) =>
            node.sourcePath ? { ...node, text: "", detail: "" } : node,
          ),
        },
      });
    }
    if (!connectedBundle(workflows))
      return yield* unavailable("Remove circular process links before exporting.");
    const bundle: StudioBundle = { format: "loopy-studio/v1", workflows };
    if (Buffer.byteLength(yield* encodeBundle(bundle)) > maxBytes)
      return yield* unavailable("Shared workflows must fit in 2 MiB.");
    return bundle;
  }, Effect.mapError(libraryFailure));

  const importBundle = Effect.fn("StudioLibrary.import")(
    function* ({ projectId, requestId, name, bundle }: StudioImportInput) {
      const { workflows } = bundle;
      if (
        !validBundle(bundle) ||
        !connectedBundle(workflows) ||
        Buffer.byteLength(yield* encodeBundle(bundle)) > maxBytes
      )
        return yield* unavailable(
          "This file is incomplete, too large or has circular process links.",
        );
      const ids = new Map(workflows.map((item, index) => [item.id, requestId + "_" + index]));
      let root: StudioSummary | undefined;
      for (const [index, item] of workflows.entries()) {
        const graph: StudioGraph = {
          links: item.graph.links,
          nodes: item.graph.nodes.map((node) => {
            const settings = node.settings;
            return settings?.kind === "process"
              ? { ...node, settings: { ...settings, workflowId: ids.get(settings.workflowId)! } }
              : node;
          }),
        };
        const suffix = " · " + index + " · " + item.name.slice(0, 68);
        const result = yield* storage.write({
          projectId,
          id: ids.get(item.id)!,
          name: index === 0 ? name : name.slice(0, 120 - suffix.length) + suffix,
          revision: 0,
          change: { type: "save", format: studioFormat(graph), graph },
        });
        if (result.status === "nameTaken")
          return yield* unavailable("That name is already in use. Choose another name.");
        if (result.status !== "saved")
          return yield* unavailable("Could not import all workflows. No changes were saved.");
        root ??= result.summary;
      }
      return root!;
    },
    sql.withTransaction,
    Effect.mapError(libraryFailure),
  );
  return StudioLibrary.of({ preferences, choose, exportBundle, importBundle });
});
export const layer = Layer.effect(StudioLibrary, make).pipe(
  Layer.provideMerge(StudioStorage.layer),
);
