import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE project_watches (
    owner TEXT PRIMARY KEY, id TEXT UNIQUE NOT NULL,
    version INTEGER NOT NULL, payload TEXT NOT NULL
  )`;
});
