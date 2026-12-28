import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE checkout_runs (
    id TEXT PRIMARY KEY, job_id TEXT NOT NULL, payload TEXT NOT NULL,
    invalidated INTEGER NOT NULL DEFAULT 0
  )`;
  yield* sql`CREATE INDEX checkout_runs_job ON checkout_runs(job_id)`;
  yield* sql`CREATE TABLE checkout_captures (
    run_id TEXT NOT NULL REFERENCES checkout_runs(id) ON DELETE CASCADE,
    subtotal_cents INTEGER NOT NULL, digest TEXT NOT NULL, png BLOB NOT NULL,
    PRIMARY KEY (run_id, subtotal_cents), UNIQUE (run_id, digest)
  )`;
});
