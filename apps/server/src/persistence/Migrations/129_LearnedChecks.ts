import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE bot_checks (
    bot_id TEXT PRIMARY KEY, revision INTEGER NOT NULL, payload TEXT NOT NULL
  )`;
  yield* sql`CREATE INDEX project_repairs_kept ON project_repairs(created_at)
    WHERE json_extract(payload,'$.kept') IS NOT NULL`;
  yield* sql`CREATE INDEX private_fixes_kept ON private_fixes(updated_at) WHERE phase='kept'`;
});
