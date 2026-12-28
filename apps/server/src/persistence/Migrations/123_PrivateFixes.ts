import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE private_fixes (
 job_id TEXT PRIMARY KEY, origin TEXT NOT NULL, project_id TEXT NOT NULL, work_key TEXT NOT NULL, worker_id TEXT UNIQUE,
 revision INTEGER NOT NULL, phase TEXT NOT NULL, updated_at TEXT NOT NULL, payload TEXT NOT NULL
)`;
  yield* sql`CREATE INDEX private_fixes_project ON private_fixes(project_id, updated_at)
    WHERE worker_id IS NOT NULL AND phase NOT IN ('dismissed','kept','stopped')`;
  yield* sql`CREATE INDEX private_fixes_match ON private_fixes(origin,work_key,updated_at) WHERE phase IN ('verified','kept','reproduced')`;
  yield* sql`CREATE INDEX private_fixes_origin ON private_fixes(origin,updated_at)`;
  yield* sql`CREATE UNIQUE INDEX private_fixes_active ON private_fixes(origin) WHERE phase IN ('proposed','preparing','checking','repairing','rechecking','stopping')`;
});
