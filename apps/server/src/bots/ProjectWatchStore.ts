import {
  BotError,
  fixLocationKey,
  ProjectWatch,
  ProjectWatchReport,
  ProjectWatchFile,
  PositiveInt,
  type FixLocation,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { conflict } from "./checkout/FixStore.ts";

// Version also advances for clock work. Only user decisions or invalidation change the grant revision.
const Record = Schema.Struct({
  version: PositiveInt,
  plan: ProjectWatch,
  slot: Schema.NullOr(
    Schema.Struct({
      day: Schema.String,
      phase: Schema.Literals(["prepared", "delivering", "delivered"]),
      file: ProjectWatchFile,
    }),
  ),
  report: Schema.NullOr(ProjectWatchReport),
});
export type WatchRecord = typeof Record.Type;
const encode = Schema.encodeEffect(Schema.fromJsonString(Record));
const decode = Schema.decodeEffect(Schema.fromJsonString(Record));
const isBotError = Schema.is(BotError);
const failure = (cause: unknown) =>
  isBotError(cause)
    ? cause
    : new BotError({ code: "storage", message: "Could not read or update this assignment." });

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const updates = yield* Reactivity.make;
  const get = Effect.fn("WatchStore.get")(function* (owner: FixLocation) {
    const [row] = yield* sql<{
      payload: string;
    }>`SELECT payload FROM project_watches WHERE owner=${fixLocationKey(owner)}`;
    return row ? yield* decode(row.payload) : null;
  }, Effect.mapError(failure));

  const read = Effect.fn("WatchStore.read")(function* (id: string) {
    const [row] = yield* sql<{
      payload: string;
    }>`SELECT payload FROM project_watches WHERE id=${id}`;
    if (!row) return yield* conflict();
    return yield* decode(row.payload);
  }, Effect.mapError(failure));

  const save = Effect.fn("WatchStore.save")(function* (record: WatchRecord) {
    const { plan, version } = record;
    const owner = fixLocationKey(plan.owner);
    const next = { ...record, version: version + 1 };
    const payload = yield* encode(next);
    const rows =
      version === 0
        ? yield* sql`INSERT INTO project_watches (owner,id,version,payload) VALUES (${owner},${plan.id},1,${payload})
        ON CONFLICT DO NOTHING RETURNING id`
        : yield* sql`UPDATE project_watches SET version=version+1,payload=${payload}
        WHERE owner=${owner} AND id=${plan.id} AND version=${version} RETURNING id`;
    if (!rows.length) return yield* conflict();
    yield* sql.afterCommit(updates.invalidate([owner, "assigned"]));
    return next;
  }, Effect.mapError(failure));

  const remove = Effect.fn("WatchStore.remove")(function* ({ plan, version }: WatchRecord) {
    const rows =
      yield* sql`DELETE FROM project_watches WHERE id=${plan.id} AND version=${version} RETURNING owner`;
    if (!rows.length) return yield* conflict();
    yield* sql.afterCommit(updates.invalidate([fixLocationKey(plan.owner), "assigned"]));
  }, Effect.mapError(failure));

  const pending = Effect.gen(function* () {
    const rows = yield* sql<{ payload: string }>`SELECT payload FROM project_watches
      WHERE json_extract(payload,'$.plan.state') IN ('review','active','paused') ORDER BY owner`;
    return yield* Effect.forEach(rows, (row) => decode(row.payload));
  }).pipe(Effect.mapError(failure));
  return {
    read,
    get,
    save,
    remove,
    pending,
    assigned: updates.stream(["assigned"], pending.pipe(Effect.map((rows) => rows.length > 0))),
    observe: (owner: FixLocation) => updates.stream([fixLocationKey(owner)], get(owner)),
    transaction: <A>(task: Effect.Effect<A, BotError>) =>
      sql.withTransaction(task).pipe(Effect.mapError(failure)),
  };
});
