import { BotProcedure, type ProjectId, type RunId, type ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { practiceReport } from "../orchestration-v2/TestReport.ts";
import type { StoredProfile } from "./BotStore.ts";

const decode = Schema.decodeUnknownEffect(BotProcedure);

type Scope = {
  profile: StoredProfile;
  projectId: ProjectId;
  threadId: ThreadId;
  runId: RunId;
};

export const observePractice = Effect.fn("BotStore.observePractice")(function* (
  sql: SqlClient.SqlClient,
  { profile, projectId, threadId, runId }: Scope,
) {
  // Read the final command only if it followed an edit. Never copy a
  // transcript, paths or tool output into the bot's memory.
  const [last] = yield* sql<{ command: string | null; tail: string | null }>`SELECT
    substr(json_extract(c.payload_json,'$.input'),1,1025) AS command,
    substr(json_extract(c.payload_json,'$.output'),-2048) AS tail
    FROM orchestration_v2_projection_turn_items c
    WHERE c.thread_id=${threadId} AND c.run_id=${runId} AND c.parent_item_id IS NULL
      AND c.type='command_execution' AND c.status='completed'
      AND json_extract(c.payload_json,'$.exitCode')=0
      AND NOT coalesce(json_extract(c.payload_json,'$.outputIndicatesFailure'),0)
      AND NOT coalesce(json_extract(c.payload_json,'$.monitor'),0)
      AND c.ordinal=(SELECT max(ordinal) FROM orchestration_v2_projection_turn_items
        WHERE thread_id=${threadId} AND run_id=${runId}
          AND type IN ('command_execution','file_change'))
      AND EXISTS (SELECT 1 FROM orchestration_v2_projection_turn_items
        WHERE thread_id=${threadId} AND run_id=${runId} AND parent_item_id IS NULL
          AND type='file_change' AND status='completed' AND ordinal<c.ordinal)`;
  if (!last?.command || !last.tail || last.command.length > 1024) return;
  const report = practiceReport(last.command, last.tail);
  if (
    !report ||
    profile.notes.some((n) => n.projectId === projectId && n.procedure?.runner === report.runner)
  )
    return;
  const { runner, tests } = report;
  const revision = profile.workRevision ?? profile.revision;
  const recorded = yield* sql`UPDATE bot_turns SET info_json=json_set(info_json,
      '$.practice',json_object('runner',${runner},'tests',${tests}))
    WHERE thread_id=${threadId} AND run_id=${runId}
      AND json_extract(info_json,'$.id')=${profile.id}
      AND json_extract(info_json,'$.projectId')=${projectId}
      AND json_extract(info_json,'$.revision')>=${revision}
      AND NOT EXISTS (SELECT 1 FROM bot_checks WHERE bot_id=${profile.id} AND json_extract(payload,'$.paused')=1)
      AND json_type(info_json,'$.practice') IS NULL RETURNING run_id`;
  if (!recorded.length) return;

  // One vote per live conversation. Bound work by recent receipts, even for
  // hosts that keep years of history. A declined offer stays quiet.
  const evidence =
    yield* sql`WITH recent AS (SELECT rowid AS seq,* FROM bot_turns ORDER BY rowid DESC LIMIT 512),
    matches AS (SELECT b.seq,b.thread_id,b.run_id,r.completed_at,
        json_extract(b.info_json,'$.practice.tests') AS tests,
        json_extract(b.info_json,'$.practice.offered') AS offered
      FROM recent b JOIN orchestration_v2_projection_runs r USING(run_id,thread_id)
      JOIN orchestration_v2_projection_threads t USING(thread_id)
      WHERE t.project_id=${projectId} AND t.archived_at IS NULL AND t.deleted_at IS NULL
        AND r.status='completed' AND r.completed_at IS NOT NULL
        AND CASE WHEN json_valid(t.payload_json) THEN json_extract(t.payload_json,'$.bot.id') END=${profile.id}
        AND json_extract(b.info_json,'$.id')=${profile.id}
        AND json_extract(b.info_json,'$.projectId')=${projectId}
        AND json_extract(b.info_json,'$.revision')>=${revision}
        AND json_extract(b.info_json,'$.practice.runner')=${runner})
    SELECT thread_id AS threadId, run_id AS runId, tests, completed_at AS passedAt
    FROM matches WHERE NOT EXISTS (SELECT 1 FROM matches WHERE offered=1)
    GROUP BY thread_id ORDER BY max(seq) DESC LIMIT 3`;
  if (evidence.length !== 3 || !evidence.some((item) => item.runId === runId)) return;
  return yield* decode({ runner, evidence });
});
