import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE team_questions (
    sequence INTEGER PRIMARY KEY,
    job_id TEXT NOT NULL REFERENCES team_requests(id) ON DELETE CASCADE,
    member_id TEXT NOT NULL,
    request_id TEXT NOT NULL,
    text TEXT NOT NULL,
    include_result INTEGER NOT NULL,
    sent_at TEXT NOT NULL,
    status TEXT NOT NULL,
    answer TEXT,
    UNIQUE(job_id,member_id,request_id)
  )`;
  yield* sql`CREATE INDEX team_side_history ON team_questions(job_id,member_id,sequence)`;
  yield* sql`CREATE UNIQUE INDEX team_side_active ON team_questions(job_id,member_id) WHERE status='asking'`;
});
