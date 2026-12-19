import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Activation lives apart from the saved graph, so no save or import can turn it on.
  yield* sql`
    CREATE TABLE studio_automations (
      project_id TEXT NOT NULL,
      workflow_id TEXT NOT NULL,
      active INTEGER NOT NULL,
      revision INTEGER NOT NULL,
      pinned_json TEXT NOT NULL,
      model_json TEXT,
      can_read_files INTEGER NOT NULL,
      hook_id TEXT NOT NULL UNIQUE,
      hook_token TEXT,
      cursor TEXT,
      last_run_id TEXT,
      last_run_at TEXT,
      last_error TEXT,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (project_id, workflow_id)
    ) WITHOUT ROWID
  `;
});
