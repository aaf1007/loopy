import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Home requests can precede the first turn and are keyed by the bot until a thread exists.
  yield* sql`CREATE TRIGGER discard_home_teams
    AFTER UPDATE OF deleted_at ON orchestration_v2_projection_threads
    WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL
      AND CASE WHEN json_valid(OLD.payload_json) THEN json_extract(OLD.payload_json,'$.bot.home')=1 ELSE 0 END
    BEGIN
      DELETE FROM team_requests WHERE thread_id IS NULL
        AND json_extract(payload,'$.request.lead.id')=json_extract(OLD.payload_json,'$.bot.id');
    END`;
});
