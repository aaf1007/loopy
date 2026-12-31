import type { WeekdayBrief, WeekdayPlan } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

export function nextWeekday(
  at: DateTime.Utc,
  { timeZone, hour }: Pick<WeekdayPlan, "timeZone" | "hour">,
) {
  const local = DateTime.setZoneNamedUnsafe(at, timeZone);
  let date = DateTime.setParts(local, { hour, minute: 0, second: 0, millisecond: 0 });
  if (DateTime.toEpochMillis(date) <= DateTime.toEpochMillis(at))
    date = DateTime.add(date, { days: 1 });
  const day = DateTime.getPart(date, "weekDay");
  if (day === 0 || day === 6) date = DateTime.add(date, { days: day === 6 ? 2 : 1 });
  return DateTime.formatIso(date);
}

export const readLimitMs = 60_000;

export function weekdayStep({ plan, receipt }: WeekdayBrief, at: DateTime.Utc) {
  if (plan.state !== "active") return null;
  const now = DateTime.toEpochMillis(at);
  if (receipt?.state === "running") {
    const expires = Date.parse(receipt.updatedAt) + readLimitMs * 2;
    return now >= expires
      ? { type: "interrupted" as const }
      : { type: "wait" as const, until: expires };
  }
  const due = Date.parse(plan.nextAt);
  if (now < due) return { type: "wait" as const, until: due };
  // Catch a short sleep. Never backfill older inboxes after a weekend away.
  return {
    type: now - due >= 60 * 60_000 ? ("missed" as const) : ("run" as const),
    nextAt: nextWeekday(at, plan),
  };
}
