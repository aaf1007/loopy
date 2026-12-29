import {
  BotError,
  type MorningReview,
  type MorningReport,
  type MorningItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { denied } from "./checkout/FixAuthority.ts";

type PlanRef = Pick<MorningReview, "id" | "revision">;
type Status = "reserved" | "prepared" | "interrupted" | "review" | "missed" | "empty";
type Slot = { status: Status; job_id: string | null; delivered_at: number | null };
type Report = Effect.Effect<MorningReport, BotError>;
type Guard = Effect.Effect<void, BotError>;

export type ContainedPreparation = (input: {
  agreement: PlanRef;
  item: Pick<MorningItem, "entry" | "entryRevision">;
  cutoff: number;
  check: Guard;
}) => Effect.Effect<{ jobId: string }, BotError>;

export function windowFor(instant: DateTime.Utc, timeZone: string) {
  const local = DateTime.setZoneNamedUnsafe(instant, timeZone);
  const time = (hour: number, minute: number) =>
    DateTime.toEpochMillis(DateTime.setParts(local, { hour, minute, second: 0, millisecond: 0 }));
  return {
    day: DateTime.formatIsoDate(local),
    start: time(7, 30),
    cutoff: time(7, 50),
    delivery: time(8, 0),
    now: DateTime.toEpochMillis(instant),
  };
}
const encodeClaim = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Array(Schema.Union([Schema.String, Schema.Number]))),
);
const isBotError = Schema.is(BotError);
const failure = (error: unknown) =>
  isBotError(error)
    ? error
    : new BotError({ code: "storage", message: "The morning review is unavailable." });

export const make = Effect.fn("MorningWindows.make")(function* ({
  current,
  eligible,
  report,
  runner,
  onDelivered,
}: {
  current: (ref: PlanRef) => Effect.Effect<MorningReview, BotError>;
  eligible: (plan: MorningReview) => Guard;
  report: (plan: MorningReview) => Report;
  runner?: ContainedPreparation;
  onDelivered: (plan: MorningReview) => Effect.Effect<void>;
}) {
  const sql = yield* SqlClient.SqlClient;
  const active = Effect.fn("MorningWindows.active")(function* (ref: PlanRef) {
    const plan = yield* current(ref);
    if (plan.state !== "active" || DateTime.formatIso(yield* DateTime.now) >= plan.expiresAt)
      return yield* denied();
    return plan;
  });
  const read = Effect.fn("MorningWindows.read")(function* (id: string, day: string) {
    const [row] =
      yield* sql<Slot>`SELECT status,job_id,delivered_at FROM morning_windows WHERE agreement_id=${id} AND day=${day}`;
    return row;
  }, Effect.mapError(failure));
  const interrupt = Effect.fn("MorningWindows.interrupt")(function* (id: string) {
    yield* sql`UPDATE morning_windows SET status='interrupted' WHERE agreement_id=${id} AND status='reserved'`;
  }, Effect.mapError(failure));
  const recover = sql`UPDATE morning_windows SET status='interrupted' WHERE status='reserved'`.pipe(
    Effect.asVoid,
    Effect.mapError(failure),
  );

  const reserve = Effect.fn("MorningWindows.reserve")(function* (
    plan: MorningReview,
    window: ReturnType<typeof windowFor>,
    status: Status,
    entry?: MorningItem,
  ) {
    const claim = entry
      ? yield* encodeClaim([
          plan.projectId,
          plan.source.key,
          plan.source.revision,
          entry.entry,
          entry.entryRevision,
        ])
      : null;
    const rows =
      yield* sql`INSERT INTO morning_windows(agreement_id,day,revision,claim,started_at,cutoff,status)
    SELECT ${plan.id},${window.day},${plan.revision},${claim},${entry ? window.now : null},${window.cutoff},${status}
      FROM morning_reviews WHERE id=${plan.id} AND revision=${plan.revision} AND state='active'
    ON CONFLICT DO NOTHING RETURNING agreement_id`;
    return rows.length === 1;
  }, Effect.mapError(failure));

  // Called with the host clock. Nothing in this module installs a schedule or subscribes to mail.
  const advance = Effect.fn("MorningWindows.advance")(function* (ref: PlanRef) {
    const plan = yield* active(ref);
    const window = windowFor(yield* DateTime.now, plan.timeZone);
    const { day, now, start, cutoff, delivery } = window;
    if (now < start) return null;
    const previous = yield* read(plan.id, day);
    if (!previous && now < cutoff) {
      const latest = yield* report(plan);
      const first = latest.items.find((item) => item.eligible);
      if (
        !runner ||
        !plan.checkoutSetup ||
        !plan.activeSince ||
        Date.parse(plan.activeSince) > start ||
        !first ||
        latest.limited
      ) {
        yield* reserve(plan, window, first ? "review" : "empty");
      } else {
        if (yield* reserve(plan, window, "reserved", first)) {
          const deadline = Math.min(cutoff, now + 120_000);
          const check = Effect.gen(function* () {
            const valid = yield* active(ref);
            yield* eligible(valid);
            const live = yield* report(valid);
            const row = yield* read(plan.id, day);
            const candidate = live.items.find((item) => item.eligible);
            yield* active(ref);
            const at = DateTime.toEpochMillis(yield* DateTime.now);
            if (
              row?.status !== "reserved" ||
              candidate?.entry !== first.entry ||
              candidate.entryRevision !== first.entryRevision ||
              live.limited ||
              at < now ||
              at >= deadline
            )
              return yield* denied();
          });
          const prepare = Effect.gen(function* () {
            yield* check;
            const { jobId } = yield* runner({
              agreement: { id: plan.id, revision: plan.revision },
              item: { entry: first.entry, entryRevision: first.entryRevision },
              cutoff: deadline,
              check,
            });
            yield* check;
            yield* sql`UPDATE morning_windows SET job_id=${jobId},status='prepared'
                 WHERE agreement_id=${plan.id} AND day=${day} AND status='reserved' AND revision=${plan.revision}
                 AND EXISTS(SELECT 1 FROM morning_reviews WHERE id=${plan.id} AND revision=${plan.revision} AND state='active')`;
          });
          const remaining = deadline - DateTime.toEpochMillis(yield* DateTime.now);
          yield* prepare.pipe(
            Effect.timeout(Math.max(0, remaining)),
            Effect.onError(() => interrupt(plan.id).pipe(Effect.ignore)),
            Effect.ignore,
          );
        } else {
          // Another agreement may already own this report. Keep the morning delivery for this one.
          yield* reserve(plan, window, "review");
        }
      }
    }
    if (!previous && now >= cutoff) yield* reserve(plan, window, "missed");
    if (now >= delivery && previous?.delivered_at == null) {
      yield* active(ref);
      const data = yield* report(plan);
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* active(ref);
          const rows = yield* sql`UPDATE morning_windows SET delivered_at=${now}
           WHERE agreement_id=${plan.id} AND day=${day} AND delivered_at IS NULL RETURNING agreement_id`;
          if (rows.length === 1) {
            yield* sql`UPDATE morning_reviews SET report=${data.observedAt} WHERE id=${plan.id} AND revision=${plan.revision} AND state='active'`;
            yield* sql.afterCommit(onDelivered(plan));
          }
        }),
      );
    }
    return yield* read(plan.id, day);
  }, Effect.mapError(failure));
  return { advance, read, interrupt, recover };
});
