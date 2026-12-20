import {
  type EnvironmentId,
  ProjectId,
  type StudioRunRef,
  studioWorkflowName,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

import { readStudioSnapshot, unavailable } from "../project/StudioSnapshot.ts";
import type * as Workflows from "./Workflows.ts";

export const dispatchBatchRun = Effect.fn("WorkflowBatchDispatch.start")(function* (
  sql: SqlClient.SqlClient,
  engine: Workflows.Workflows["Service"],
  snapshotId: string,
) {
  const [row] = yield* sql<{ project_id: string; run_id: string | null; status: string | null }>`
    SELECT s.project_id, r.run_id, r.status FROM studio_run_inputs s
    LEFT JOIN workflow_runs r ON r.workflow=${studioWorkflowName} AND r.idempotency_key=s.snapshot_id
    WHERE s.snapshot_id=${snapshotId}
  `;
  if (!row) return yield* unavailable("This batch target is unavailable.");
  if (row.run_id && row.status !== "running") return row.run_id;
  const { batch, documents } = yield* readStudioSnapshot(sql, snapshotId);
  if (!batch) return yield* unavailable("This is not a profile run.");
  const {
    workspaceRoot: _root,
    fingerprint: _fingerprint,
    sourceEnvironmentId: _source,
    ...metadata
  } = batch;
  const ref: StudioRunRef = {
    projectId: ProjectId.make(row.project_id),
    workflowId: documents[0]!.id,
    revision: documents[0]!.revision,
    snapshotId,
    batch: metadata,
  };
  const result = yield* engine
    .start(studioWorkflowName, ref, {
      studio: true,
      idempotencyKey: snapshotId,
    })
    .pipe(Effect.mapError((error) => unavailable(error.message)));
  return result.runId;
});

// A crash can fall between committing the snapshots, writing a run row and handing it to the engine.
// Replaying the original start key also covers a row that never reached its first step.
export const recoverWorkflowBatches = Effect.fn("WorkflowBatchDispatch.recover")(function* (
  sql: SqlClient.SqlClient,
  engine: Workflows.Workflows["Service"],
  environmentId: EnvironmentId,
) {
  const pending = yield* sql<{ snapshot_id: string }>`
    SELECT s.snapshot_id FROM studio_run_inputs s
    LEFT JOIN workflow_runs r ON r.workflow=${studioWorkflowName} AND r.idempotency_key=s.snapshot_id
    WHERE s.snapshot_id GLOB 'batch_*' AND (r.run_id IS NULL OR r.status='running')
      AND json_extract(s.snapshot_json,'$.batch.sourceEnvironmentId')=${environmentId}
  `;
  for (const row of pending) {
    yield* dispatchBatchRun(sql, engine, row.snapshot_id).pipe(
      Effect.catch(() => Effect.logWarning("Could not restore a profile workflow run.")),
    );
  }
});
