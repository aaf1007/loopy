import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE team_requests (
    sequence INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    location TEXT NOT NULL,
    thread_id TEXT,
    active INTEGER NOT NULL,
    payload TEXT NOT NULL
  )`;
  yield* sql`CREATE UNIQUE INDEX team_active ON team_requests(location) WHERE active = 1`;
  yield* sql`CREATE INDEX team_history ON team_requests(location,sequence)`;
  yield* sql`CREATE INDEX team_thread ON team_requests(thread_id)`;
  yield* sql`CREATE TRIGGER discard_team_requests
    AFTER UPDATE OF deleted_at ON orchestration_v2_projection_threads
    WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL
    BEGIN
      DELETE FROM team_requests WHERE thread_id = NEW.thread_id;
    END`;
});
