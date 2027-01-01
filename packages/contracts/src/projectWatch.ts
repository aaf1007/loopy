import * as Schema from "effect/Schema";
import { IsoDateTime, NonNegativeInt, PositiveInt, ProjectId, ThreadId } from "./baseSchemas.ts";
import { BotBriefItem } from "./botBrief.ts";
import { CheckoutRun } from "./checkout.ts";
import { FixOrigin } from "./privateFixes.ts";
import { ProjectCheck, ProjectObservation } from "./projectChecks.ts";

const ref = { id: CheckoutRun.fields.id, revision: PositiveInt };
const selection = {
  owner: FixOrigin,
  projectId: ProjectId,
  timeZone: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
  check: Schema.NullOr(ProjectCheck),
};
export const ProjectWatch = Schema.Struct({
  ...ref,
  ...selection,
  projectTitle: Schema.String,
  workspaceRoot: Schema.String,
  state: Schema.Literals(["review", "active", "paused", "expired", "unavailable"]),
  reviewUntil: IsoDateTime,
  expiresAt: IsoDateTime,
  activeSince: IsoDateTime,
  nextReportAt: Schema.optionalKey(IsoDateTime),
  hostOffsetsMs: Schema.optionalKey(Schema.Record(IsoDateTime, Schema.Int)),
});
export type ProjectWatch = typeof ProjectWatch.Type;

export const ProjectWatchAction = Schema.Union([
  Schema.Struct({ action: Schema.Literal("review"), ...selection }),
  Schema.Struct({ ...ref, action: Schema.Literals(["confirm", "revoke", "pause", "resume"]) }),
  Schema.Struct({ ...ref, action: Schema.Literal("dismiss"), deliveredAt: IsoDateTime }),
]);
export type ProjectWatchAction = typeof ProjectWatchAction.Type;

export const ProjectWatchFile = Schema.Union([
  Schema.Literals(["none", "missed", "interrupted", "unavailable"]),
  ProjectObservation,
]);
export type ProjectWatchFile = typeof ProjectWatchFile.Type;

export const ProjectWatchReport = Schema.Struct({
  day: Schema.String,
  deliveredAt: IsoDateTime,
  file: ProjectWatchFile,
  activity: Schema.NullOr(
    Schema.Struct({
      total: NonNegativeInt,
      working: NonNegativeInt,
      items: Schema.Array(
        Schema.Struct({
          threadId: ThreadId,
          reason: BotBriefItem.fields.reason,
        }),
      ).check(Schema.isMaxLength(3)),
    }),
  ),
});
export type ProjectWatchReport = typeof ProjectWatchReport.Type;

export const ProjectWatchSnapshot = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("empty") }),
  Schema.Struct({
    kind: Schema.Literal("ended"),
    ...ref,
    reason: Schema.Literals(["expired", "unavailable"]),
  }),
  Schema.Struct({
    kind: Schema.Literal("watch"),
    plan: ProjectWatch,
    report: Schema.NullOr(ProjectWatchReport),
  }),
]);
export type ProjectWatchSnapshot = typeof ProjectWatchSnapshot.Type;
