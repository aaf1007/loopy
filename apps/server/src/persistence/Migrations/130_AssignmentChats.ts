import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// Private questions never enter the worker or parent event log.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE assignment_chats (
    sequence INTEGER PRIMARY KEY,
    scope TEXT NOT NULL,
    parent_id TEXT NOT NULL,
    child_id TEXT NOT NULL,
    request_id TEXT NOT NULL,
    input_json TEXT NOT NULL,
    reply_json TEXT,
    UNIQUE(scope, request_id)
  )`;
  yield* sql`CREATE INDEX assignment_history ON assignment_chats(scope,sequence)`;
  yield* sql`CREATE INDEX assignment_pending ON assignment_chats(sequence) WHERE reply_json IS NULL`;
  yield* sql`CREATE INDEX assignment_parent ON assignment_chats(parent_id)`;
  yield* sql`CREATE INDEX assignment_child ON assignment_chats(child_id)`;
  yield* sql`CREATE TRIGGER discard_assignment_chats
    AFTER UPDATE OF deleted_at ON orchestration_v2_projection_threads
    WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL
    BEGIN
      DELETE FROM assignment_chats WHERE parent_id = NEW.thread_id OR child_id = NEW.thread_id;
    END`;
});
