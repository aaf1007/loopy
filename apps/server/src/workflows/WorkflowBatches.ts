import {
  StudioRunError,
  studioWorkflowName,
  type WorkflowBatchPreview,
  type WorkflowBatchPreviewInput,
  type WorkflowBatchStartInput,
  type WorkflowBatchTarget,
  type WorkflowRun,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as StudioRuns from "../project/StudioRuns.ts";
import { encodeSnapshot, readStudioSnapshot, unavailable } from "../project/StudioSnapshot.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Targets from "./WorkflowBatchTargets.ts";
import { dispatchBatchRun } from "./WorkflowBatchDispatch.ts";
import * as Workflows from "./Workflows.ts";

type Permissions = { readonly canReadFiles: boolean };
type Source = Omit<WorkflowBatchPreviewInput, "targets">;
type Confirmed = WorkflowBatchStartInput["targets"][number];

export class WorkflowBatches extends Context.Service<
  WorkflowBatches,
  {
    readonly preview: (
      input: WorkflowBatchPreviewInput,
      permissions: Permissions,
    ) => Effect.Effect<WorkflowBatchPreview, StudioRunError>;
    readonly start: (
      input: WorkflowBatchStartInput,
      permissions: Permissions,
    ) => Effect.Effect<readonly string[], StudioRunError>;
    readonly resume: (
      runId: string,
      permissions: Permissions,
    ) => Effect.Effect<void, Workflows.WorkflowError | StudioRunError>;
    readonly retry: (
      runId: string,
      permissions: Permissions,
    ) => Effect.Effect<string, StudioRunError>;
  }
>()("t3/workflows/WorkflowBatches") {}

function uniqueTargets<T extends WorkflowBatchTarget>(targets: readonly T[]): T[] {
  const unique = new Map<string, T>();
  for (const target of targets) {
    const key = JSON.stringify([target.environmentId, target.projectId]);
    if (!unique.has(key)) unique.set(key, target);
  }
  return [...unique.values()];
}

const snapshotKey = (batchId: string, index: number, attempt: number) =>
  `batch_${batchId}_${index}_${attempt}`;
const isRunError = Schema.is(StudioRunError);
const failure = (error: unknown) =>
  isRunError(error) ? error : unavailable("Could not check the workflow batch.");
const encodeIdentity = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const settings = yield* ServerSettings.ServerSettingsService;
  const projects = yield* Targets.WorkflowBatchTargets;
  const links = yield* PeerLinks.PeerLinks;
  const http = yield* HttpClient.HttpClient;
  const studio = yield* StudioRuns.StudioRuns;
  const workflows = yield* Workflows.Workflows;
  const digest = yield* Digest.Digest;

  const checkSource = Effect.fn("WorkflowBatches.checkSource")(function* (source: Source) {
    if (source.environmentId !== (yield* environment.getEnvironmentId))
      return yield* unavailable("Wrong workflow host.");
    if (!(yield* settings.getSettings).workflowsEnabled) return yield* unavailable(Workflows.OFF);
    yield* projects.local(source.projectId);
  }, Effect.mapError(failure));

  const prepare = Effect.fn("WorkflowBatches.prepare")(function* (
    source: Source,
    target: WorkflowBatchTarget,
    permissions: Permissions,
  ) {
    const linked = target.environmentId !== source.environmentId;
    const { project, host } = linked
      ? yield* Targets.readLinkedProject(links, http, target)
      : {
          project: yield* projects.local(target.projectId),
          host: (yield* environment.getDescriptor).label,
        };
    if (project.id !== target.projectId || project.workspaceRoot !== target.workspaceRoot)
      return yield* unavailable("The project moved. Review the destinations again.");
    const snapshot = yield* studio.prepareBatchTarget(
      {
        projectId: source.projectId,
        id: source.id,
        revision: source.revision,
        requestId: "batch_check",
        request: "",
      },
      permissions,
      { project, linked },
    );
    const identity = {
      environmentId: target.environmentId,
      projectId: project.id,
      title: project.title,
      host,
    };
    const bytes = new TextEncoder().encode(
      yield* encodeIdentity([
        source.environmentId,
        source.projectId,
        identity,
        project.workspaceRoot,
        snapshot,
      ]),
    );
    const fingerprint = Buffer.from(yield* digest.digest(Digest.sha256, bytes)).toString("hex");
    return { snapshot, fingerprint, identity };
  }, Effect.mapError(failure));

  const preview: WorkflowBatches["Service"]["preview"] = Effect.fn("WorkflowBatches.preview")(
    function* (input, permissions) {
      yield* checkSource(input);
      return yield* Effect.forEach(
        uniqueTargets(input.targets),
        (target) =>
          prepare(input, target, permissions).pipe(
            Effect.match({
              onSuccess: ({ fingerprint }) => ({ ...target, eligible: true as const, fingerprint }),
              onFailure: (error) => ({
                ...target,
                eligible: false as const,
                reason: error.message,
              }),
            }),
          ),
        { concurrency: 2 },
      );
    },
  );

  const validate = Effect.fn("WorkflowBatches.validate")(function* (
    source: Source,
    target: Confirmed,
    permissions: Permissions,
  ) {
    const prepared = yield* prepare(source, target, permissions);
    if (prepared.fingerprint !== target.fingerprint)
      return yield* unavailable("The workflow or destination changed. Review the batch again.");
    return prepared;
  });

  const save = Effect.fn("WorkflowBatches.save")(function* (
    source: Source,
    id: string,
    json: string,
  ) {
    yield* sql`INSERT INTO studio_run_inputs(snapshot_id,project_id,workflow_id,revision,thread_id,snapshot_json)
      VALUES(${id},${source.projectId},${source.id},${source.revision},NULL,${json})`;
  });

  // Store the complete set in one commit before the first engine call. Index zero seals the list:
  // resubmitting an existing ID can neither grow it nor change the meaning of any slot.
  const start: WorkflowBatches["Service"]["start"] = Effect.fn("WorkflowBatches.start")(function* (
    input,
    permissions,
  ) {
    const { batchId, profileName, request } = input;
    const targets = uniqueTargets(input.targets);
    if (targets.length === 0 || !request.trim())
      return yield* unavailable("Choose projects and enter a request.");
    yield* checkSource(input);
    const rows = yield* Effect.forEach(targets, (target, index) =>
      Effect.gen(function* () {
        const { snapshot, fingerprint, identity } = yield* validate(input, target, permissions);
        const batch = {
          batchId,
          profileName,
          index,
          count: targets.length,
          attempt: 0,
          target: identity,
          sourceEnvironmentId: input.environmentId,
          workspaceRoot: target.workspaceRoot,
          fingerprint,
        };
        return {
          key: snapshotKey(batchId, index, 0),
          json: yield* encodeSnapshot({ ...snapshot, request, batch }),
        };
      }),
    );
    return yield* StudioRuns.withStudioStartLock(
      Effect.gen(function* () {
        yield* sql.withTransaction(
          Effect.gen(function* () {
            for (const row of rows) {
              const [saved] = yield* sql<{ project_id: string; snapshot_json: string }>`
                SELECT project_id,snapshot_json FROM studio_run_inputs WHERE snapshot_id=${row.key}
              `;
              if (!saved) yield* save(input, row.key, row.json);
              else if (saved.project_id !== input.projectId || saved.snapshot_json !== row.json)
                return yield* unavailable(
                  "This batch was already confirmed with a different selection.",
                );
            }
          }),
        );
        return yield* Effect.forEach(rows, (row) => dispatchBatchRun(sql, workflows, row.key));
      }),
    );
  }, Effect.mapError(failure));

  const retryRun = Effect.fn("WorkflowBatches.retryRun")(function* (
    run: WorkflowRun,
    permissions: Permissions,
  ) {
    const { runId } = run;
    const ref = run.studio;
    if (!ref?.batch || (run.status !== "stopped" && run.status !== "paused"))
      return yield* unavailable("Only a failed profile run can be retried.");
    const saved = yield* readStudioSnapshot(sql, ref.snapshotId);
    const batch = saved.batch;
    if (!batch) return yield* unavailable("This batch is unavailable.");
    const source = {
      environmentId: batch.sourceEnvironmentId,
      projectId: ref.projectId,
      id: ref.workflowId,
      revision: ref.revision,
    };
    yield* checkSource(source);
    yield* validate(
      source,
      { ...batch.target, workspaceRoot: batch.workspaceRoot, fingerprint: batch.fingerprint },
      permissions,
    );
    if (run.status === "paused") {
      yield* workflows.resume(runId, { pauses: run.pauses, updatedAt: run.updatedAt });
      return runId;
    }
    const next = { ...batch, attempt: batch.attempt + 1 };
    const key = snapshotKey(next.batchId, next.index, next.attempt);
    const json = yield* encodeSnapshot({ ...saved, batch: next });
    return yield* StudioRuns.withStudioStartLock(
      Effect.gen(function* () {
        const [existing] = yield* sql`SELECT 1 FROM studio_run_inputs WHERE snapshot_id=${key}`;
        if (!existing) yield* save(source, key, json);
        return yield* dispatchBatchRun(sql, workflows, key);
      }),
    );
  }, Effect.mapError(failure));
  const retry: WorkflowBatches["Service"]["retry"] = Effect.fn("WorkflowBatches.retry")(function* (
    runId,
    permissions,
  ) {
    return yield* retryRun((yield* workflows.get(runId)).run, permissions);
  }, Effect.mapError(failure));

  // The regular Runs feed can resume a paused step too. It must observe the same destination checks.
  const resume: WorkflowBatches["Service"]["resume"] = Effect.fn("WorkflowBatches.resume")(
    function* (runId, permissions) {
      const [batch] = yield* sql`
        SELECT 1 FROM workflow_runs WHERE run_id=${runId}
          AND workflow=${studioWorkflowName} AND idempotency_key GLOB 'batch_*'
      `.pipe(Effect.mapError(failure));
      if (!batch) return yield* workflows.resume(runId);
      const { run } = yield* workflows.get(runId);
      if (run.status === "paused") yield* retryRun(run, permissions);
    },
  );
  return WorkflowBatches.of({ preview, start, retry, resume });
});
export const layer = Layer.effect(WorkflowBatches, make).pipe(
  Layer.provideMerge([StudioRuns.layer, Targets.layer]),
);
