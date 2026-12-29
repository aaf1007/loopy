import { BotError, ProjectRepair, fixLocationKey, type FixLocation } from "@t3tools/contracts";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Effect from "effect/Effect";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { conflict } from "./checkout/FixStore.ts";

const encode = Schema.encodeEffect(Schema.fromJsonString(ProjectRepair));
const decode = Schema.decodeEffect(Schema.fromJsonString(ProjectRepair));
const isBotError = Schema.is(BotError);
const storage = (cause: unknown) =>
  isBotError(cause)
    ? cause
    : new BotError({ code: "storage", message: "Could not load project requests." });

// Overlapping service scopes on the same host must see each other's launches and feed updates.
const coordination = Effect.gen(function* () {
  return {
    updates: yield* Reactivity.make,
    locks: yield* KeyedLock.make<string>(),
    preparing: new Set<string>(),
  };
});
const clients = new WeakMap<SqlClient.SqlClient, Effect.Success<typeof coordination>>();

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const candidate = yield* coordination;
  const shared = clients.get(sql) ?? candidate;
  clients.set(sql, shared);
  const { updates, locks } = shared;
  const get = Effect.fn("RepairStore.get")(function* (id: string) {
    const [row] = yield* sql<{
      payload: string;
    }>`SELECT payload FROM project_repairs WHERE id=${id}`;
    if (!row) return yield* conflict();
    return yield* decode(row.payload);
  }, Effect.mapError(storage));
  const at = Effect.fn("RepairStore.at")(function* (location: FixLocation) {
    const origin = fixLocationKey(location);
    const thread = location.kind === "thread" ? location.threadId : null;
    // Limit history, never live Stop controls. Match the exact run so a follow-up can't revive a card.
    const rows = yield* sql<{ payload: string }>`
      WITH recent AS (
        SELECT rowid AS position FROM project_repairs
        WHERE phase <> 'dismissed' AND (origin=${origin} OR worker_id=${thread})
        ORDER BY created_at DESC,rowid DESC LIMIT 8
      ), visible AS (
        SELECT position FROM recent
        UNION
        SELECT job.rowid FROM orchestration_v2_projection_runs run
          CROSS JOIN project_repairs job ON job.worker_id=run.thread_id
        WHERE run.status IN ('queued','preparing','starting','running','waiting')
          AND job.origin=${origin} AND job.phase='launched' AND run.run_id=json_extract(job.payload,'$.runId')
      )
      SELECT payload FROM project_repairs WHERE rowid IN visible ORDER BY created_at DESC,rowid DESC
    `;
    return yield* Effect.forEach(rows, (row) => decode(row.payload));
  }, Effect.mapError(storage));
  const save = Effect.fn("RepairStore.save")(function* (
    job: ProjectRepair,
    expected: ProjectRepair["phase"] | null,
    workerId = job.threadId,
  ) {
    const origin = fixLocationKey(job.origin);
    const payload = yield* encode(job);
    const rows =
      expected === null
        ? yield* sql`INSERT INTO project_repairs(id,origin,created_at,phase,payload)
          VALUES (${job.id},${origin},${job.createdAt},${job.phase},${payload}) ON CONFLICT DO NOTHING RETURNING id`
        : yield* sql`UPDATE project_repairs SET phase=${job.phase},worker_id=${job.threadId},payload=${payload}
          WHERE id=${job.id} AND phase=${expected} RETURNING id`;
    if (!rows.length) return yield* conflict();
    const keys = [origin, "kept"];
    if (workerId) keys.push("thread:" + workerId);
    if (job.origin.kind === "home") keys.push("homes");
    yield* sql.afterCommit(updates.invalidate(keys));
    return job;
  }, Effect.mapError(storage));

  // Most recent result per Home plus older live workers. Pending reviews outrank completed runs.
  const homes = Effect.gen(function* () {
    const rows = yield* sql<{ payload: string }>`
      WITH latest AS (
        SELECT rowid AS position, ROW_NUMBER() OVER (
          PARTITION BY origin ORDER BY created_at DESC,rowid DESC
        ) AS rank FROM project_repairs WHERE origin GLOB 'home:*' AND phase <> 'dismissed'
      ), visible AS (
        SELECT position FROM latest WHERE rank=1
        UNION
        SELECT job.rowid FROM orchestration_v2_projection_runs run
          CROSS JOIN project_repairs job ON job.worker_id=run.thread_id
        WHERE run.status IN ('queued','preparing','starting','running','waiting')
          AND job.origin GLOB 'home:*' AND job.phase='launched' AND run.run_id=json_extract(job.payload,'$.runId')
      )
      SELECT payload FROM project_repairs WHERE rowid IN visible ORDER BY created_at DESC,rowid DESC
    `;
    return yield* Effect.forEach(rows, (row) => decode(row.payload));
  }).pipe(Effect.mapError(storage));

  /** Kept results whose lessons belong to this bot: the worker, or the Home that asked without one. */
  const kept = Effect.fn("RepairStore.kept")(function* (botId: string) {
    const rows = yield* sql<{ payload: string }>`SELECT payload FROM project_repairs
      WHERE json_extract(payload,'$.kept') IS NOT NULL AND phase='launched'
        AND COALESCE(json_extract(payload,'$.worker.id'),json_extract(payload,'$.origin.id'))=${botId}
      ORDER BY created_at DESC,rowid DESC LIMIT 8`;
    return yield* Effect.forEach(rows, (row) => decode(row.payload));
  }, Effect.mapError(storage));

  const startingIds = sql<{
    id: string;
  }>`SELECT id FROM project_repairs WHERE phase='starting'`.pipe(
    Effect.map((rows) => rows.map((row) => row.id)),
    Effect.mapError(storage),
  );
  return {
    withLock: locks.withLock,
    preparing: shared.preparing,
    get,
    save,
    at,
    startingIds,
    kept,
    keptChanges: updates.stream(["kept"], Effect.void),
    homes: updates.stream(["homes"], homes),
    observe: (location: FixLocation) => updates.stream([fixLocationKey(location)], at(location)),
  };
});
