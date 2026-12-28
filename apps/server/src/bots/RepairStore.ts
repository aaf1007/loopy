import { BotError, ProjectRepair, fixLocationKey, type FixLocation } from "@t3tools/contracts";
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

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const updates = yield* Reactivity.make;
  const get = Effect.fn("RepairStore.get")(function* (id: string) {
    const [row] = yield* sql<{
      payload: string;
    }>`SELECT payload FROM project_repairs WHERE id=${id}`;
    if (!row) return yield* conflict();
    return yield* decode(row.payload);
  }, Effect.mapError(storage));
  const at = Effect.fn("RepairStore.at")(function* (location: FixLocation) {
    const rows = yield* sql<{ payload: string }>`SELECT payload FROM project_repairs
      WHERE phase <> 'dismissed' AND (origin=${fixLocationKey(location)} OR worker_id=${location.kind === "thread" ? location.threadId : null})
      ORDER BY created_at DESC,rowid DESC LIMIT 8`;
    return yield* Effect.forEach(rows, (row) => decode(row.payload));
  }, Effect.mapError(storage));
  const save = Effect.fn("RepairStore.save")(function* (
    job: ProjectRepair,
    expected: ProjectRepair["phase"] | null,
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
    const keys = job.threadId ? [origin, "thread:" + job.threadId] : [origin];
    yield* sql.afterCommit(updates.invalidate(keys));
    return job;
  }, Effect.mapError(storage));

  const starting = Effect.gen(function* () {
    const rows = yield* sql<{
      payload: string;
    }>`SELECT payload FROM project_repairs WHERE phase='starting'`;
    return yield* Effect.forEach(rows, (row) => decode(row.payload));
  }).pipe(Effect.mapError(storage));
  return {
    get,
    save,
    at,
    starting,
    observe: (location: FixLocation) => updates.stream([fixLocationKey(location)], at(location)),
  };
});
