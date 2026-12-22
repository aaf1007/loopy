import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE issue_queues (
      queue_id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      tracker TEXT NOT NULL,
      host TEXT NOT NULL,
      scope TEXT NOT NULL,
      base_remote TEXT NOT NULL,
      base_branch TEXT NOT NULL,
      max_running INTEGER NOT NULL,
      model_json TEXT NOT NULL,
      runtime_mode TEXT NOT NULL,
      instructions TEXT NOT NULL,
      external_json TEXT NOT NULL,
      status TEXT NOT NULL,
      error TEXT,
      created_at TEXT NOT NULL
    ) WITHOUT ROWID
  `;
  yield* sql`
    CREATE TABLE issue_queue_tasks (
      queue_id TEXT NOT NULL,
      task_id TEXT NOT NULL,
      position INTEGER NOT NULL,
      issue_json TEXT NOT NULL,
      waits_for_json TEXT NOT NULL,
      state TEXT NOT NULL,
      waits_json TEXT NOT NULL,
      attempt INTEGER NOT NULL,
      thread_id TEXT,
      branch TEXT,
      base_commit TEXT,
      error TEXT,
      PRIMARY KEY (queue_id, task_id)
    ) WITHOUT ROWID
  `;
});
