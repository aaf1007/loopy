import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE thread_lead_launches (
    request_id TEXT PRIMARY KEY NOT NULL,
    lead_id TEXT NOT NULL REFERENCES thread_leads(thread_id) ON DELETE CASCADE,
    fingerprint TEXT NOT NULL
  )`;
  yield* sql`CREATE INDEX thread_lead_receipts ON thread_lead_launches(lead_id)`;
  yield* sql`ALTER TABLE thread_lead_links ADD COLUMN worker_json TEXT`;
  yield* sql`ALTER TABLE thread_lead_links ADD COLUMN run_id TEXT`;
});
