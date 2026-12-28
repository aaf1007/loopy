import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE project_repairs (
    id TEXT PRIMARY KEY, origin TEXT NOT NULL, worker_id TEXT UNIQUE,
    created_at TEXT NOT NULL, phase TEXT NOT NULL, payload TEXT NOT NULL
  )`;
  yield* sql`CREATE UNIQUE INDEX project_repairs_pending ON project_repairs(origin)
    WHERE phase IN ('pending','starting')`;
  yield* sql`CREATE INDEX project_repairs_history ON project_repairs(origin,created_at)
    WHERE phase <> 'dismissed'`;
});
