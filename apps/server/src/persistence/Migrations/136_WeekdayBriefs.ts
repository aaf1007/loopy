import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE bot_weekday_briefs(
    bot_id TEXT PRIMARY KEY REFERENCES bot_profiles(id) ON DELETE CASCADE,
    payload TEXT NOT NULL
  ) WITHOUT ROWID`;
});
