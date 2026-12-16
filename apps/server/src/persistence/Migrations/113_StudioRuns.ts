import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // The workflow engine lists recent runs frequently. Keep resolved files out of those rows.
  yield* sql`
    CREATE TABLE studio_run_inputs (
      snapshot_id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      workflow_id TEXT NOT NULL,
      revision INTEGER NOT NULL,
      thread_id TEXT,
      snapshot_json TEXT NOT NULL
    ) WITHOUT ROWID
  `;
  yield* sql`CREATE INDEX studio_thread_runs ON studio_run_inputs(project_id,thread_id) WHERE thread_id IS NOT NULL`;
});
