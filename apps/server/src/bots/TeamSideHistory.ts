import {
  BotError,
  TeamExchange,
  type TeamQuestion,
  type TeamQuestionTarget,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { conflict } from "./checkout/FixStore.ts";

const decode = Schema.decodeUnknownEffect(TeamExchange);
const isBotError = Schema.is(BotError);
const storage = (error: unknown) =>
  isBotError(error)
    ? error
    : new BotError({ code: "storage", message: "Could not open this teammate chat." });
const key = ({ jobId, memberId }: TeamQuestionTarget) => JSON.stringify([jobId, memberId]);

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const updates = yield* Reactivity.make;
  yield* sql`UPDATE team_questions SET status='interrupted' WHERE status='asking'`.pipe(
    Effect.orDie,
  );

  const recent = Effect.fn("TeamSideHistory.recent")(function* ({
    jobId,
    memberId,
  }: TeamQuestionTarget) {
    const rows = yield* sql<{ include_result: number }>`SELECT request_id AS id,text,include_result,
      sent_at AS sentAt,status,answer FROM team_questions WHERE job_id=${jobId}
      AND member_id=${memberId} ORDER BY sequence DESC LIMIT 40`;
    return yield* Effect.forEach(rows.toReversed(), (row) =>
      decode({ ...row, includeResult: row.include_result === 1 }),
    );
  }, Effect.mapError(storage));

  const reserve = Effect.fn("TeamSideHistory.reserve")(function* (input: TeamQuestion) {
    const { id, target, text, includeResult } = input;
    const { jobId, memberId } = target;
    const now = DateTime.formatIso(yield* DateTime.now);
    const inserted = yield* sql`INSERT INTO team_questions
      (job_id,member_id,request_id,text,include_result,sent_at,status)
      SELECT ${jobId},${memberId},${id},${text},${Number(includeResult)},${now},'asking'
      WHERE EXISTS (SELECT 1 FROM team_requests WHERE id=${jobId})
      ON CONFLICT DO NOTHING RETURNING sequence`;
    if (!inserted.length) {
      const [row] = yield* sql<{ text: string; include_result: number }>`SELECT text,include_result
       FROM team_questions WHERE job_id=${jobId} AND member_id=${memberId} AND request_id=${id}`;
      if (row?.text !== text || row.include_result !== Number(includeResult))
        return yield* conflict();
      return false;
    }
    yield* sql.afterCommit(updates.invalidate([key(target)]));
    return true;
  }, Effect.mapError(storage));

  const finish = Effect.fn("TeamSideHistory.finish")(function* (
    { target, id }: TeamQuestion,
    answer: string | null,
  ) {
    const changed =
      yield* sql`UPDATE team_questions SET answer=${answer},status=${answer === null ? "failed" : "answered"}
      WHERE job_id=${target.jobId} AND member_id=${target.memberId} AND request_id=${id}
      AND status='asking' RETURNING sequence`;
    if (changed.length) yield* sql.afterCommit(updates.invalidate([key(target)]));
  }, Effect.mapError(storage));
  return {
    recent,
    reserve,
    finish,
    observe: (target: TeamQuestionTarget) => updates.stream([key(target)], recent(target)),
  };
});
