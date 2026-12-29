import {
  BotError,
  FixJob,
  fixLocationKey,
  fixRunning,
  type FixLocation,
  type ProjectId,
  type FixReceipt,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const decode = Schema.decodeEffect(Schema.fromJsonString(FixJob));
const encode = Schema.encodeEffect(Schema.fromJsonString(FixJob));
type MatchingWork = Pick<
  FixJob,
  "projectId" | "access" | "baseSha" | "worker" | "assignment" | "origin"
>;
const encodeKey = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Array(Schema.Union([Schema.String, Schema.Number, Schema.Null]))),
);
const workKey = (job: MatchingWork) =>
  encodeKey([
    job.projectId,
    job.baseSha,
    job.access,
    job.worker?.id ?? null,
    job.worker?.revision ?? null,
    job.assignment?.id ?? null,
    job.assignment?.revision ?? null,
    job.assignment?.entry ?? null,
    job.assignment?.entryRevision ?? null,
  ]);
const failed = () =>
  new BotError({ code: "storage", message: "The private result could not be saved." });
export const conflict = () =>
  new BotError({ code: "conflict", message: "The job changed. Review its current status." });
const isBotError = Schema.is(BotError);
const mapError = (cause: unknown) => (isBotError(cause) ? cause : failed());

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const updates = yield* Reactivity.make;
  const notify = (job: FixJob) =>
    sql.afterCommit(
      updates.invalidate([
        fixLocationKey(job.origin),
        "work:" + job.projectId,
        "kept",
        ...(job.origin.kind === "home" ? ["homes"] : []),
        ...(job.threadId ? ["thread:" + job.threadId] : []),
      ]),
    );
  const read = Effect.fn("FixStore.read")(function* (jobId: string) {
    const [row] = yield* sql<{
      payload: string;
    }>`SELECT payload FROM private_fixes WHERE job_id=${jobId}`;
    if (!row) return yield* conflict();
    return yield* decode(row.payload);
  }, Effect.mapError(mapError));
  const current = Effect.fn("FixStore.current")(function* (ref: FixReceipt) {
    const job = yield* read(ref.jobId);
    if (job.revision !== ref.revision) return yield* conflict();
    return job;
  });
  const at = Effect.fn("FixStore.at")(function* (location: FixLocation) {
    const key = fixLocationKey(location);
    const rows = yield* sql<{ payload: string }>`SELECT payload FROM private_fixes
     WHERE (origin=${key} OR worker_id=${location.kind === "thread" ? location.threadId : null}) AND phase <> 'dismissed'
     ORDER BY updated_at DESC,rowid DESC LIMIT 8`;
    return yield* Effect.forEach(rows, (row) => decode(row.payload));
  }, Effect.mapError(mapError));
  // Lookup of a completed incident cannot depend on the number of cards shown in Home.
  const matching = Effect.fn("FixStore.matching")(function* (work: MatchingWork) {
    const key = yield* workKey(work);
    const origin = fixLocationKey(work.origin);
    const rows = yield* sql<{ payload: string }>`SELECT payload FROM private_fixes
      WHERE origin=${origin} AND phase IN ('proposed','preparing','checking','repairing','rechecking','stopping')
      UNION ALL SELECT payload FROM (SELECT payload FROM private_fixes
        WHERE origin=${origin} AND work_key=${key} AND phase IN ('verified','kept','reproduced')
        ORDER BY updated_at DESC,rowid DESC LIMIT 1)`;
    return yield* Effect.forEach(rows, (row) => decode(row.payload));
  }, Effect.mapError(mapError));
  const latestHomeJobs = Effect.fn("FixStore.latestHomeJobs")(function* () {
    const rows = yield* sql<{ payload: string }>`
      SELECT payload FROM private_fixes WHERE rowid IN (
        SELECT rowid FROM (
          SELECT rowid, ROW_NUMBER() OVER (PARTITION BY origin ORDER BY
            phase IN ('proposed','preparing','checking','repairing','rechecking','stopping') DESC,
            updated_at DESC, rowid DESC) AS rank
          FROM private_fixes WHERE origin GLOB 'home:*' AND phase <> 'dismissed'
        ) WHERE rank=1
      ) ORDER BY origin`;
    return yield* Effect.forEach(rows, (row) => decode(row.payload));
  }, Effect.mapError(mapError));
  const inProject = Effect.fn("FixStore.inProject")(function* (projectId: ProjectId) {
    const rows = yield* sql<{
      payload: string;
    }>`SELECT payload FROM private_fixes WHERE project_id=${projectId}
      AND worker_id IS NOT NULL AND phase NOT IN ('dismissed','kept','stopped') ORDER BY updated_at DESC LIMIT 50`;
    return yield* Effect.forEach(rows, (row) => decode(row.payload));
  }, Effect.mapError(mapError));
  const kept = Effect.fn("FixStore.kept")(function* (botId: string) {
    const rows = yield* sql<{ payload: string }>`SELECT payload FROM private_fixes
      WHERE phase='kept'
        AND COALESCE(json_extract(payload,'$.worker.id'),json_extract(payload,'$.origin.id'))=${botId}
      ORDER BY updated_at DESC,rowid DESC LIMIT 8`;
    return yield* Effect.forEach(rows, (row) => decode(row.payload));
  }, Effect.mapError(mapError));
  const create = Effect.fn("FixStore.create")(function* (job: FixJob) {
    const payload = yield* encode(job);
    const rows =
      yield* sql`INSERT INTO private_fixes(job_id,origin,project_id,work_key,revision,updated_at,phase,payload)
      VALUES (${job.jobId},${fixLocationKey(job.origin)},${job.projectId},${yield* workKey(job)},${job.revision},${job.updatedAt},${job.phase},${payload}) ON CONFLICT DO NOTHING RETURNING job_id`;
    if (rows.length !== 1) return yield* conflict();
    yield* notify(job);
    return job;
  }, Effect.mapError(mapError));
  const change = Effect.fn("FixStore.change")(function* (
    previous: FixJob,
    patch: Partial<
      Pick<
        FixJob,
        | "phase"
        | "approvedByDevice"
        | "threadId"
        | "runId"
        | "baselineId"
        | "afterId"
        | "reason"
        | "lastCheck"
        | "conditions"
      >
    >,
  ) {
    const job = {
      ...previous,
      ...patch,
      revision: previous.revision + 1,
      updatedAt: DateTime.formatIso(yield* DateTime.now),
    };
    const payload = yield* encode(job);
    const rows =
      yield* sql`UPDATE private_fixes SET payload=${payload},revision=${job.revision},updated_at=${job.updatedAt},phase=${job.phase},worker_id=${job.threadId}
      WHERE job_id=${job.jobId} AND revision=${previous.revision} RETURNING job_id`;
    if (rows.length !== 1) return yield* conflict();
    yield* notify(job);
    return job;
  }, Effect.mapError(mapError));
  // Never replay a half-finished edit after a host restart. The worktree and evidence stay on disk.
  const recover = Effect.gen(function* () {
    const rows = yield* sql<{
      payload: string;
    }>`SELECT payload FROM private_fixes WHERE phase IN ('preparing','checking','repairing','rechecking','stopping')`;
    for (const row of rows) {
      const job = yield* decode(row.payload);
      if (job.phase === "stopping") {
        if (job.reason !== "interrupted") yield* change(job, { reason: "interrupted" });
      } else if (fixRunning(job.phase))
        yield* change(job, { phase: "stopped", reason: "interrupted" });
    }
  }).pipe(Effect.mapError(mapError));
  return {
    read,
    current,
    at,
    matching,
    create,
    change,
    recover,
    kept,
    keptChanges: updates.stream(["kept"], Effect.void),
    homes: updates.stream(["homes"], latestHomeJobs()),
    projectWork: (id: ProjectId) => updates.stream(["work:" + id], inProject(id)),
    observe: (location: FixLocation) => updates.stream([fixLocationKey(location)], at(location)),
  };
});
