import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // An absent thread row inherits. A present row with no workflow explicitly opts out.
  yield* sql`
    CREATE TABLE studio_choices(
      project_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      workflow_id TEXT,
      PRIMARY KEY(project_id,thread_id)
    ) WITHOUT ROWID
  `;
});
