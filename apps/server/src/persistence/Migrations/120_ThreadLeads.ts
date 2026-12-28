import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE thread_lead_revision (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    revision INTEGER NOT NULL
  )`;
  yield* sql`INSERT INTO thread_lead_revision VALUES (1, 0)`;
  yield* sql`CREATE TABLE thread_leads (
    thread_id TEXT PRIMARY KEY NOT NULL,
    project_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    goal TEXT NOT NULL,
    completed INTEGER NOT NULL
  )`;
  yield* sql`CREATE TABLE thread_lead_links (
    thread_id TEXT PRIMARY KEY NOT NULL,
    lead_id TEXT NOT NULL REFERENCES thread_leads(thread_id) ON DELETE CASCADE,
    CHECK (thread_id <> lead_id)
  )`;
  yield* sql`CREATE INDEX thread_lead_members ON thread_lead_links(lead_id)`;
});
