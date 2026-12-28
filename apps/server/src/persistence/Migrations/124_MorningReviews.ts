import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE morning_reviews (
 id TEXT PRIMARY KEY,owner TEXT NOT NULL, revision INTEGER NOT NULL, state TEXT NOT NULL,
 plan TEXT NOT NULL, report TEXT
 )`;
  yield* sql`CREATE UNIQUE INDEX morning_reviews_active ON morning_reviews(owner) WHERE state IN ('review','active','paused')`;
  yield* sql`CREATE TABLE morning_windows (
 agreement_id TEXT NOT NULL, day TEXT NOT NULL, revision INTEGER NOT NULL, claim TEXT UNIQUE,
 started_at INTEGER,cutoff INTEGER, status TEXT NOT NULL,job_id TEXT, delivered_at INTEGER,
 PRIMARY KEY(agreement_id,day)
 )`;
});
