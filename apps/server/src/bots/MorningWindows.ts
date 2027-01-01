import {
  BotError,
  type MorningReview,
  type ProjectWatch,
  type MorningReport,
  type MorningItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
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
}) => Effect.Effect<{ jobId: string } | null, BotError>;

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

// A late host can still deliver today's report. A manual refresh doesn't consume tomorrow.
export function nextReportAt(
  plan: Pick<MorningReview | ProjectWatch, "state" | "timeZone" | "activeSince" | "expiresAt">,
  at: DateTime.Utc,
  last?: { day: string; delivered: boolean },
) {
  if (plan.state !== "active" || !plan.activeSince) return;
  const { day, delivery, now } = windowFor(at, plan.timeZone);
  const since = Date.parse(plan.activeSince);
  if (since > now || (last && last.day > day)) return;
  const next =
    since >= delivery || (last?.day === day && last.delivered)
      ? windowFor(
          DateTime.toUtc(DateTime.add(DateTime.setZoneNamedUnsafe(at, plan.timeZone), { days: 1 })),
          plan.timeZone,
        ).delivery
      : delivery;
  return next < Date.parse(plan.expiresAt)
    ? DateTime.formatIso(DateTime.makeUnsafe(next))
    : undefined;
}

// Overdue requests stay in the brief for a person to review.
function nextIncident(report: MorningReport, now: number) {
  return report.items.find(
    (item) => item.eligible && (item.due === null || Date.parse(item.due) > now),
  );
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
  onChange,
}: {
  current: (ref: PlanRef) => Effect.Effect<MorningReview, BotError>;
  eligible: (plan: MorningReview) => Guard;
  report: (plan: MorningReview) => Report;
  runner?: ContainedPreparation;
  onChange: (plan: MorningReview) => Effect.Effect<void>;
}) {
  const sql = yield* SqlClient.SqlClient;
  const wake = yield* Queue.dropping<void>(1);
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
  const latestWindow = Effect.fn("MorningWindows.latestWindow")(function* (id: string) {
    const [row] = yield* sql<
      Slot & { day: string }
    >`SELECT day,status,job_id,delivered_at FROM morning_windows WHERE agreement_id=${id} ORDER BY day DESC LIMIT 1`;
    return row;
  }, Effect.mapError(failure));
  const nextReport = Effect.fn("MorningWindows.nextReport")(function* (plan: MorningReview) {
    if (plan.state !== "active" || !plan.checkoutSetup || !plan.activeSince) return;
    const last = yield* latestWindow(plan.id);
    return nextReportAt(
      plan,
      yield* DateTime.now,
      last && { day: last.day, delivered: last.delivered_at != null },
    );
  });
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
        AND NOT EXISTS (SELECT 1 FROM morning_windows WHERE agreement_id=${plan.id} AND day>${window.day})
    ON CONFLICT DO NOTHING RETURNING agreement_id`;
    return rows.length === 1;
  }, Effect.mapError(failure));

  const advance = Effect.fn("MorningWindows.advance")(function* (ref: PlanRef) {
    const plan = yield* active(ref);
    const window = windowFor(yield* DateTime.now, plan.timeZone);
    const { day, now, start, cutoff, delivery } = window;
    if (now < start) return null;
    const last = yield* latestWindow(plan.id);
    if (last && last.day > day) return null;
    const previous = last?.day === day ? last : undefined;
    if (!previous && now < cutoff) {
      const latest = yield* report(plan);
      const first = nextIncident(latest, now);
      if (
        !runner ||
        !plan.checkoutSetup ||
        !plan.activeSince ||
        Date.parse(plan.activeSince) > start ||
        !first ||
        latest.limited
      ) {
        yield* reserve(
          plan,
          window,
          latest.items.some((item) => item.eligible) ? "review" : "empty",
        );
      } else {
        if (yield* reserve(plan, window, "reserved", first)) {
          const deadline = Math.min(
            cutoff,
            now + 120_000,
            first.due ? Date.parse(first.due) : Infinity,
          );
          const check = Effect.gen(function* () {
            const valid = yield* active(ref);
            yield* eligible(valid);
            const live = yield* report(valid);
            const row = yield* latestWindow(plan.id);
            yield* active(ref);
            const at = DateTime.toEpochMillis(yield* DateTime.now);
            const candidate = nextIncident(live, at);
            if (
              row?.day !== day ||
              row.status !== "reserved" ||
              candidate?.entry !== first.entry ||
              candidate.entryRevision !== first.entryRevision ||
              candidate.due !== first.due ||
              live.limited ||
              at < now ||
              at >= deadline
            )
              return yield* denied();
          });
          const prepare = Effect.gen(function* () {
            yield* check;
            const attempt = yield* runner({
              agreement: { id: plan.id, revision: plan.revision },
              item: { entry: first.entry, entryRevision: first.entryRevision },
              cutoff: deadline,
              check,
            });
            yield* check;
            yield* sql`UPDATE morning_windows SET job_id=${attempt?.jobId ?? null},status=${attempt ? "prepared" : "review"}
                 WHERE agreement_id=${plan.id} AND day=${day} AND status='reserved' AND revision=${plan.revision}
                 AND EXISTS(SELECT 1 FROM morning_reviews WHERE id=${plan.id} AND revision=${plan.revision} AND state='active')`;
          });
          const remaining = deadline - DateTime.toEpochMillis(yield* DateTime.now);
          yield* prepare.pipe(
            Effect.timeout(Math.max(0, remaining)),
            Effect.onError(() => interrupt(plan.id).pipe(Effect.ignore)),
            Effect.ignore,
          );
          yield* onChange(plan);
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
            yield* sql.afterCommit(onChange(plan));
          }
        }),
      );
    }
    return yield* read(plan.id, day);
  }, Effect.mapError(failure));
  const tick = Effect.fn("MorningWindows.tick")(function* (ref: PlanRef) {
    const plan = yield* active(ref);
    const at = yield* DateTime.now;
    const { day, now, start, delivery } = windowFor(at, plan.timeZone);
    if (!plan.checkoutSetup || !plan.activeSince || Date.parse(plan.activeSince) >= delivery)
      return Infinity;
    if (now < start) return start;
    const previous = yield* read(ref.id, day);
    if (previous?.delivered_at != null) return Infinity;
    if (!previous || now >= delivery) yield* advance(ref);
    return now < delivery ? delivery : Infinity;
  });

  // Dormant until an explicitly enabled plan exists. Re-read wall time after sleep or a clock change.
  const cycle = Effect.gen(function* () {
    const now = yield* DateTime.now;
    const plans = yield* sql<PlanRef>`SELECT id,revision FROM morning_reviews
      WHERE state='active' AND json_extract(plan,'$.checkoutSetup') IS NOT NULL
        AND json_extract(plan,'$.expiresAt') > ${DateTime.formatIso(now)}`;
    if (!plans.length) return yield* Queue.take(wake);
    let until = DateTime.toEpochMillis(now) + 60_000;
    for (const plan of plans) {
      const next = yield* tick(plan).pipe(Effect.orElseSucceed(() => Infinity));
      until = Math.min(until, next);
    }
    const delay = until - DateTime.toEpochMillis(yield* DateTime.now);
    if (delay > 0) yield* Queue.take(wake).pipe(Effect.timeoutOption(delay));
  });
  const clock = cycle.pipe(
    Effect.catch(() => Effect.sleep("30 seconds")),
    Effect.forever,
  );
  const changed = Queue.offer(wake, undefined).pipe(Effect.asVoid);
  return { advance, read, nextReport, interrupt, recover, clock, changed };
});
