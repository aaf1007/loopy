import type {
  BotError,
  ProjectWatch,
  ProjectWatchFile,
  ProjectWatchReport,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Brief from "./BotBrief.ts";
import type * as Checks from "./ProjectChecks.ts";
import type * as Store from "./ProjectWatchStore.ts";
import { windowFor } from "./MorningWindows.ts";
import { denied } from "./checkout/FixAuthority.ts";

type Record = Store.WatchRecord;
const limit = 20_000;
export const endsAt = (plan: ProjectWatch) =>
  Date.parse(plan.state === "review" ? plan.reviewUntil : plan.expiresAt);

type Step =
  | { type: "wait"; until: number }
  | { type: "expire" }
  | { type: "prepare"; day: string; cutoff: number }
  | { type: "deliver"; day: string; file: ProjectWatchFile; recovered: boolean };

export function nextStep({ plan, slot }: Record, at: DateTime.Utc): Step {
  const end = endsAt(plan);
  if (DateTime.toEpochMillis(at) >= end) return { type: "expire" };
  const wait = (until: number): Step => ({ type: "wait", until: Math.min(until, end) });
  if (plan.state !== "active") return wait(end);
  const { day, now, delivery, start, cutoff } = windowFor(at, plan.timeZone);
  const today = slot?.day === day ? slot : null;
  if (
    (slot && slot.day > day) ||
    today?.phase === "delivered" ||
    Date.parse(plan.activeSince) >= delivery
  ) {
    const local = DateTime.setZoneNamedUnsafe(at, plan.timeZone);
    const tomorrow = DateTime.add(DateTime.startOf(local, "day"), { days: 1 });
    return wait(
      DateTime.toEpochMillis(
        DateTime.setParts(tomorrow, { hour: plan.check ? 7 : 8, minute: plan.check ? 30 : 0 }),
      ),
    );
  }
  if (now >= delivery)
    return {
      type: "deliver",
      day,
      file: today?.file ?? (plan.check ? "missed" : "none"),
      recovered: today?.phase === "delivering",
    };
  if (!plan.check || today || now >= cutoff) return wait(delivery);
  if (now < start) return wait(start);
  return { type: "prepare", day, cutoff: Math.min(end, cutoff) };
}

export function makeWindow({
  store,
  authorize,
  brief,
  checks,
}: {
  store: Effect.Success<typeof Store.make>;
  authorize: (plan: ProjectWatch) => Effect.Effect<void, BotError>;
  brief: Pick<Effect.Success<typeof Brief.make>, "scoped">;
  checks: Pick<Effect.Success<typeof Checks.make>, "baseline">;
}) {
  const guard = Effect.fn("WatchWindow.guard")(function* (record: Record) {
    const { plan } = record;
    yield* authorize(plan);
    const current = yield* store.read(plan.id);
    if (
      current.version !== record.version ||
      current.plan.state !== "active" ||
      DateTime.toEpochMillis(yield* DateTime.now) >= endsAt(plan)
    )
      return yield* denied();
  });
  return Effect.fn("WatchWindow.advance")(function* (record: Record) {
    const { plan } = record;
    const step = nextStep(record, yield* DateTime.now);
    if (step.type === "wait" || step.type === "expire") return;
    yield* guard(record);
    const { day } = step;
    // Reserve before I/O. If this host goes away the next one reports the interruption.
    if (step.type === "prepare") {
      const claim = yield* store.save({
        ...record,
        slot: { day, phase: "prepared", file: "interrupted" },
      });
      yield* guard(claim);
      const remaining = step.cutoff - DateTime.toEpochMillis(yield* DateTime.now);
      if (!plan.check || remaining <= 0) return;
      const result = yield* checks
        .baseline(plan.workspaceRoot, plan.check)
        .pipe(Effect.timeout(Math.min(remaining, limit)), Effect.option);
      yield* guard(claim);
      if (DateTime.toEpochMillis(yield* DateTime.now) >= step.cutoff) return;
      const file = Option.getOrNull(result)?.before ?? "unavailable";
      yield* store.save({ ...claim, slot: { day, phase: "prepared", file } });
      return;
    }
    const { file } = step;
    const claim = step.recovered
      ? record
      : yield* store.save({ ...record, slot: { day, phase: "delivering", file } });
    let activity: ProjectWatchReport["activity"] = null;
    if (!step.recovered) {
      const result = yield* brief
        .scoped([plan.projectId], guard(claim))
        .pipe(Effect.timeout(limit), Effect.option);
      if (Option.isSome(result) && !result.value.unavailable.length) {
        const { total, working, items } = result.value;
        activity = {
          total,
          working,
          items: items.map(({ threadId, reason }) => ({ threadId, reason })),
        };
      }
    }
    yield* guard(claim);
    const at = yield* DateTime.now;
    if (windowFor(at, plan.timeZone).day !== day) return;
    yield* store.save({
      ...claim,
      slot: { day, phase: "delivered", file },
      report: { day, deliveredAt: DateTime.formatIso(at), file, activity },
    });
  });
}
