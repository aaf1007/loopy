import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE studio_workflows (
      project_id TEXT NOT NULL,
      id TEXT NOT NULL,
      name TEXT NOT NULL,
      format INTEGER NOT NULL,
      revision INTEGER NOT NULL,
      graph_json TEXT NOT NULL,
      archived INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY(project_id,id)
    ) WITHOUT ROWID
  `;
  yield* sql`
    CREATE UNIQUE INDEX studio_active_names ON studio_workflows(project_id, name) WHERE archived = 0
  `;
});
