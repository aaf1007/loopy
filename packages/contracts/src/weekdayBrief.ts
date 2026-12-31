import * as Schema from "effect/Schema";
import { IsoDateTime, NonNegativeInt, PositiveInt, ProjectId } from "./baseSchemas.ts";
import { BotGet } from "./bots.ts";
import { BriefSource, BriefSourceRef } from "./briefApps.ts";

const owner = { ...BotGet.fields, revision: PositiveInt };
const version = Schema.String.check(Schema.isUUID());
const timeZone = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160));
export const weekdayHours = [7, 8, 9, 10] as const;
const selection = {
  timeZone,
  hour: Schema.Literals(weekdayHours),
  projectIds: Schema.Array(ProjectId).check(Schema.isMaxLength(12)),
  sources: Schema.Array(
    Schema.Struct({
      ...BriefSourceRef.fields,
      kind: BriefSource.fields.kind,
    }),
  ).check(Schema.isMaxLength(2)),
  googleVersion: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  ),
};

export const WeekdayChange = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("save"),
    ...owner,
    version: Schema.NullOr(version),
    ...selection,
  }),
  Schema.Struct({ action: Schema.Literals(["pause", "remove"]), ...BotGet.fields, version }),
  Schema.Struct({
    action: Schema.Literal("dismiss"),
    ...BotGet.fields,
    version,
    dueAt: IsoDateTime,
  }),
]);
export type WeekdayChange = typeof WeekdayChange.Type;

export const WeekdayPlan = Schema.Struct({
  ...owner,
  version,
  ...selection,
  state: Schema.Literals(["active", "paused", "blocked"]),
  nextAt: IsoDateTime,
});
export type WeekdayPlan = typeof WeekdayPlan.Type;

// Only totals and times cross the scheduled boundary. Opening a source requires a fresh read.
export const WeekdayReceipt = Schema.Struct({
  dueAt: IsoDateTime,
  updatedAt: IsoDateTime,
  state: Schema.Literals(["running", "ready", "partial", "missed", "failed", "interrupted"]),
  mail: Schema.optionalKey(NonNegativeInt),
  calendar: Schema.optionalKey(
    Schema.Struct({
      total: NonNegativeInt,
      next: Schema.NullOr(IsoDateTime),
    }),
  ),
  projects: Schema.optionalKey(Schema.Struct({ total: NonNegativeInt, working: NonNegativeInt })),
});
export type WeekdayReceipt = typeof WeekdayReceipt.Type;

export const WeekdayBrief = Schema.Struct({
  plan: WeekdayPlan,
  receipt: Schema.NullOr(WeekdayReceipt),
});
export type WeekdayBrief = typeof WeekdayBrief.Type;

export const WeekdaySnapshot = Schema.Struct({ timeZone, brief: Schema.NullOr(WeekdayBrief) });
export type WeekdaySnapshot = typeof WeekdaySnapshot.Type;
