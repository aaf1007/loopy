import {
  studioFormat,
  StudioStorageError,
  StudioGraph,
  StudioWriteInput,
  type StudioDocument,
  type StudioGetInput,
  type StudioListInput,
  type StudioSummary,
  type StudioWriteResult,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

type Row = Omit<StudioSummary, "archived"> & { archived: number };
type RecordRow = Row & { format: number; graphJson: string };
const summary = ({ id, name, revision, archived, updatedAt }: Row): StudioSummary => ({
  id,
  name,
  revision,
  archived: archived === 1,
  updatedAt,
});
const known = (format: number): format is StudioDocument["format"] =>
  format === 1 || format === 2 || format === 3 || format === 4;
const storageError = () => new StudioStorageError({ message: "Workflow storage is unavailable." });
const valid = Schema.is(StudioWriteInput);
const codec = Schema.fromJsonString(StudioGraph);
const decode = Schema.decodeEffect(codec);
const encode = Schema.encodeEffect(codec);
export class StudioStorage extends Context.Service<
  StudioStorage,
  {
    readonly list: (
      input: typeof StudioListInput.Type,
    ) => Effect.Effect<readonly StudioSummary[], StudioStorageError>;
    readonly get: (
      input: typeof StudioGetInput.Type,
    ) => Effect.Effect<StudioDocument | null, StudioStorageError>;
    readonly write: (
      input: StudioWriteInput,
    ) => Effect.Effect<StudioWriteResult, StudioStorageError>;
  }
>()("t3/project/StudioStorage") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const find = Effect.fn("StudioStorage.find")(function* ({
    projectId,
    id,
  }: typeof StudioGetInput.Type) {
    const [row] = yield* sql<RecordRow>`
        SELECT id, name, revision, archived, updated_at AS "updatedAt", format, graph_json AS "graphJson"
        FROM studio_workflows
        WHERE project_id = ${projectId} AND id = ${id}
          AND EXISTS (SELECT 1 FROM projection_projects WHERE project_id = ${projectId} AND deleted_at IS NULL)
      `;
    return row;
  });
  const list = Effect.fn("StudioStorage.list")(
    function* ({ projectId, after }: typeof StudioListInput.Type) {
      const rows = yield* sql<Row>`
          SELECT id, name, revision, archived, updated_at AS "updatedAt"
          FROM studio_workflows
          WHERE project_id = ${projectId} AND id > ${after ?? ""}
            AND EXISTS (SELECT 1 FROM projection_projects WHERE project_id = ${projectId} AND deleted_at IS NULL)
          ORDER BY id LIMIT 100
        `;
      return rows.map(summary);
    },
    NodeSqliteClient.readOnly,
    Effect.mapError(storageError),
  );
  const get = Effect.fn("StudioStorage.get")(
    function* (input: typeof StudioGetInput.Type) {
      const row = yield* find(input);
      if (!row) return null;
      if (!known(row.format)) return yield* storageError();
      return { ...summary(row), format: row.format, graph: yield* decode(row.graphJson) };
    },
    NodeSqliteClient.readOnly,
    Effect.mapError(storageError),
  );
  const write = Effect.fn("StudioStorage.write")(
    function* (input: StudioWriteInput) {
      const { id, projectId, revision, change } = input;
      if (!valid(input)) return { status: "invalid" } as const;
      const name = input.name.trim();
      const [project] =
        yield* sql`SELECT 1 FROM projection_projects WHERE project_id=${projectId} AND deleted_at IS NULL`;
      if (!project) return { status: "unavailable" } as const;
      const row = yield* find(input);
      const archived = change.type === "archive";
      const graph = change.type === "save" ? yield* encode(change.graph) : row?.graphJson;
      if (row && !known(row.format)) return { status: "invalid" } as const;
      const format = change.type === "save" ? studioFormat(change.graph) : (row?.format ?? 1);
      // A client that declares an earlier format than the graph or row would drop what it can't read.
      if (change.type === "save" && change.format < Math.max(format, row?.format ?? 1))
        return { status: "invalid" } as const;
      // A lost acknowledgement may replay the same creation, edit or archive.
      if (
        row &&
        row.revision === revision + 1 &&
        row.name === name &&
        row.archived === Number(archived) &&
        row.graphJson === graph
      )
        return { status: "saved", summary: summary(row) } as const;
      if (
        (row?.revision ?? 0) !== revision ||
        !graph ||
        Boolean(row?.archived) !== (change.type === "restore") ||
        (!row && change.type !== "save")
      )
        return { status: "conflict" } as const;
      if (Buffer.byteLength(graph) > 2 * 1024 * 1024) return { status: "invalid" } as const;
      if (!archived) {
        const [duplicate] =
          yield* sql`SELECT 1 FROM studio_workflows WHERE project_id=${projectId} AND name=${name} AND id!=${id} AND archived=0`;
        if (duplicate) return { status: "nameTaken" } as const;
      }
      const updatedAt = yield* Clock.currentTimeMillis;
      const next = revision + 1;
      if (!row) {
        yield* sql`
          INSERT INTO studio_workflows (project_id, id, name, format, revision, graph_json, archived, updated_at)
          VALUES (${projectId}, ${id}, ${name}, ${format}, ${next}, ${graph}, 0, ${updatedAt})
        `;
      } else {
        yield* sql`
          UPDATE studio_workflows
          SET name = ${name}, format = ${format}, revision = ${next}, graph_json = ${graph},
              archived = ${Number(archived)}, updated_at = ${updatedAt}
          WHERE project_id = ${projectId} AND id = ${id} AND revision = ${revision}
        `;
      }
      return {
        status: "saved",
        summary: { id, name, revision: next, archived, updatedAt },
      } as const;
    },
    sql.withTransaction,
    Effect.mapError(storageError),
  );
  return StudioStorage.of({ get, list, write });
});
export const layer = Layer.effect(StudioStorage, make);
