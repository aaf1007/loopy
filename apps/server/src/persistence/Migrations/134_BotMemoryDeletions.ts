import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE bot_memory_deletions (
    bot_id TEXT NOT NULL,
    version TEXT NOT NULL,
    PRIMARY KEY (bot_id, version)
  ) WITHOUT ROWID`;
});
