import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // Databases that ran migration 115 before its json_valid guard reject malformed threads.
  // BotStore.homes must spell the same predicate for SQLite to use this partial index.
  yield* sql`DROP INDEX IF EXISTS bot_home`;
  yield* sql`
    CREATE UNIQUE INDEX bot_home ON orchestration_v2_projection_threads(json_extract(payload_json, '$.bot.id'))
    WHERE deleted_at IS NULL
      AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.bot.home') = 1 ELSE 0 END
  `;
});
