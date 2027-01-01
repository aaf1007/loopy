import type { ProviderThreadId, RunId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { practiceReport } from "./TestReport.ts";

type Source = { threadId: ThreadId; runId: RunId } & (
  | { providerThreadId: ProviderThreadId }
  | { afterEdit: true }
);

// A later command or edit invalidates the evidence. Keep tool transcripts
// in SQLite and retain only the runner and the number of passing cases.
export const runTestReport = Effect.fn("runTestReport")(function* (
  sql: SqlClient.SqlClient,
  source: Source,
) {
  const { threadId, runId } = source;
  const scope =
    "providerThreadId" in source
      ? sql`c.provider_thread_id=${source.providerThreadId}`
      : sql`EXISTS (SELECT 1 FROM orchestration_v2_projection_turn_items
        WHERE thread_id=${threadId} AND run_id=${runId} AND parent_item_id IS NULL
          AND type='file_change' AND status='completed' AND ordinal<c.ordinal)`;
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
      AND ${scope}`;
  if (!last?.command || !last.tail || last.command.length > 1024) return;
  return practiceReport(last.command, last.tail);
});
