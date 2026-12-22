import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE bot_profiles (
      id TEXT PRIMARY KEY,
      revision INTEGER NOT NULL,
      profile_json TEXT NOT NULL
    ) WITHOUT ROWID
  `;
  yield* sql`
    CREATE TABLE bot_connectors (
      id TEXT PRIMARY KEY,
      revision INTEGER NOT NULL,
      connector_json TEXT NOT NULL
    ) WITHOUT ROWID
  `;
  yield* sql`
    CREATE TABLE bot_turns (
      run_id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      info_json TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX bot_thread_turns ON bot_turns(thread_id)`;
  yield* sql`
    CREATE UNIQUE INDEX bot_home ON orchestration_v2_projection_threads(json_extract(payload_json, '$.bot.id'))
    WHERE deleted_at IS NULL
      AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.bot.home') = 1 ELSE 0 END
  `;
});
