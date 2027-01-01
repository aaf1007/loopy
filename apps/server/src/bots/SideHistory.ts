import {
  assignmentChatKey,
  BotError,
  SideExchange,
  SideReply,
  type AssignmentChat,
  type AssignmentCheck,
  type SideInput,
} from "@t3tools/contracts";
import * as Equal from "effect/Equal";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const encode = Schema.encodeEffect(Schema.fromJsonString(SideExchange));
const encodeReply = Schema.encodeEffect(Schema.fromJsonString(SideReply));
const decode = Schema.decodeEffect(Schema.fromJsonString(SideExchange));
const decodeReply = Schema.decodeEffect(Schema.fromJsonString(SideReply));
const isBotError = Schema.is(BotError);
const failure = (cause: unknown) =>
  isBotError(cause)
    ? cause
    : new BotError({ code: "storage", message: "Could not open this side chat." });
const conflict = () =>
  new BotError({ code: "conflict", message: "This side message has already changed." });
type Row = { input_json: string; reply_json: string | null };
const read = Effect.fnUntraced(function* (row: Row) {
  const input = yield* decode(row.input_json);
  return row.reply_json === null ? input : { ...input, reply: yield* decodeReply(row.reply_json) };
});

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const updates = yield* Reactivity.make;

  const recent = Effect.fn("SideHistory.recent")(function* (target: AssignmentChat) {
    const rows = yield* sql<Row>`SELECT input_json,reply_json FROM assignment_chats
      WHERE scope=${assignmentChatKey(target)} ORDER BY sequence DESC LIMIT 40`;
    return yield* Effect.forEach(rows.toReversed(), read);
  }, Effect.mapError(failure));

  const reserve = Effect.fn("SideHistory.reserve")(function* (
    target: AssignmentChat,
    input: SideInput & { check?: AssignmentCheck },
  ) {
    const scope = assignmentChatKey(target);
    const exchange = { ...input, sentAt: DateTime.formatIso(yield* DateTime.now), reply: null };
    // Devices mint different message IDs for the same live check. Claim the
    // check and write its receipt atomically, scoped to this provider turn.
    const guide =
      !input.check && input.action === "guide" && input.turn
        ? sql`json_extract(input_json, '$.action')='guide'
            AND json_extract(input_json, '$.turn.runId')=${input.turn.runId}
            AND json_extract(input_json, '$.turn.providerTurnId')=${input.turn.providerTurnId}
            AND json_extract(input_json, '$.text')=${input.text}`
        : undefined;
    const claim = input.check
      ? sql`json_extract(input_json, '$.check.runId')=${input.check.runId}`
      : guide;
    const inserted =
      yield* sql`INSERT INTO assignment_chats (scope,parent_id,child_id,request_id,input_json)
      SELECT ${scope},${target.threadId},${target.childThreadId},${input.id},${yield* encode(exchange)}
      WHERE NOT EXISTS (
        SELECT 1 FROM orchestration_v2_projection_threads
        WHERE thread_id IN (${target.threadId},${target.childThreadId}) AND deleted_at IS NOT NULL
      )
      ${
        claim
          ? sql`AND NOT EXISTS (
        SELECT 1 FROM assignment_chats WHERE scope=${scope}
        AND ${claim}
        AND (reply_json IS NULL OR json_extract(reply_json, '$.type') IN ('sent','interrupted'))
      )`
          : sql``
      }
      ON CONFLICT(scope,request_id) DO NOTHING RETURNING sequence`;
    if (!inserted.length) {
      const [row] = yield* sql<Row>`SELECT input_json,reply_json FROM assignment_chats
        WHERE scope=${scope} AND (request_id=${input.id} ${guide ? sql`OR (${guide})` : sql``})
        ORDER BY (request_id=${input.id}) DESC, sequence DESC LIMIT 1`;
      if (!row) return yield* conflict();
      const prior = yield* read(row);
      if (
        prior.text !== input.text ||
        prior.action !== input.action ||
        !Equal.equals(prior.check, input.check) ||
        prior.turn?.runId !== input.turn?.runId ||
        prior.turn?.providerTurnId !== input.turn?.providerTurnId
      )
        return yield* conflict();
      return { created: false, exchange: prior };
    }
    yield* sql.afterCommit(updates.invalidate([scope]));
    return { created: true, exchange };
  }, Effect.mapError(failure));

  const finish = Effect.fn("SideHistory.finish")(function* (
    target: AssignmentChat,
    id: string,
    reply: SideReply,
  ) {
    const scope = assignmentChatKey(target);
    const [row] =
      yield* sql<Row>`UPDATE assignment_chats SET reply_json=${yield* encodeReply(reply)}
      WHERE scope=${scope} AND request_id=${id} AND reply_json IS NULL RETURNING input_json,reply_json`;
    if (!row) return yield* conflict();
    yield* sql.afterCommit(updates.invalidate([scope]));
    return yield* read(row);
  }, Effect.mapError(failure));

  return {
    recent,
    reserve,
    finish,
    observe: (target: AssignmentChat) =>
      updates.stream([assignmentChatKey(target)], recent(target)),
    recover:
      sql`UPDATE assignment_chats SET reply_json='{"type":"interrupted"}' WHERE reply_json IS NULL`.pipe(
        Effect.asVoid,
        Effect.mapError(failure),
      ),
  };
});
