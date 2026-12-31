import { BotError, WeekdayBrief } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { conflict } from "./BotStore.ts";

const codec = Schema.fromJsonString(WeekdayBrief);
const decode = Schema.decodeEffect(codec);
const encode = Schema.encodeEffect(codec);
const isBotError = Schema.is(BotError);
const failure = (error: unknown) =>
  isBotError(error)
    ? error
    : new BotError({ code: "storage", message: "Could not update the weekday brief." });
type Row = { bot_id: string; payload: string };
export type Stored = WeekdayBrief & { payload: string };
const readRow = Effect.fn("WeekdayStore.readRow")(function* ({ bot_id, payload }: Row) {
  const brief = yield* decode(payload);
  if (brief.plan.id !== bot_id) return yield* failure(null);
  return { ...brief, payload };
}, Effect.mapError(failure));

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const updates = yield* Reactivity.make;
  const get = Effect.fn("WeekdayStore.get")(function* (id: string) {
    const [row] = yield* sql<Row>`SELECT bot_id,payload FROM bot_weekday_briefs WHERE bot_id=${id}`;
    return row ? yield* readRow(row) : null;
  }, Effect.mapError(failure));
  const all = Effect.gen(function* () {
    const rows = yield* sql<Row>`SELECT bot_id,payload FROM bot_weekday_briefs ORDER BY bot_id`;
    return yield* Effect.forEach(rows, readRow);
  }).pipe(Effect.mapError(failure));
  // Compare the exact record we read. The grant ID survives a clock tick but not a replacement.
  const save = Effect.fn("WeekdayStore.save")(function* (
    previous: Stored | null,
    { plan, receipt }: WeekdayBrief,
  ) {
    const { id } = plan;
    const payload = yield* encode({ plan, receipt });
    const rows = previous
      ? yield* sql`UPDATE bot_weekday_briefs SET payload=${payload}
        WHERE bot_id=${id} AND payload=${previous.payload} RETURNING bot_id`
      : yield* sql`INSERT INTO bot_weekday_briefs (bot_id,payload) VALUES (${id},${payload}) ON CONFLICT DO NOTHING RETURNING bot_id`;
    if (!rows.length) return yield* conflict();
    yield* sql.afterCommit(updates.invalidate([id, "plans"]));
    return { plan, receipt, payload };
  }, Effect.mapError(failure));
  const remove = Effect.fn("WeekdayStore.remove")(function* ({ plan: { id }, payload }: Stored) {
    const rows =
      yield* sql`DELETE FROM bot_weekday_briefs WHERE bot_id=${id} AND payload=${payload} RETURNING bot_id`;
    if (!rows.length) return yield* conflict();
    yield* sql.afterCommit(updates.invalidate([id, "plans"]));
  }, Effect.mapError(failure));
  return {
    get,
    all,
    save,
    remove,
    observe: (id: string) => updates.stream([id], get(id)),
    plans: updates.stream(["plans"], all),
  };
});
