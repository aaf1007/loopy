import * as Schema from "effect/Schema";
import { IsoDateTime, NonNegativeInt, PositiveInt, ProjectId, ThreadId } from "./baseSchemas.ts";
import { BotGet } from "./bots.ts";

export const BotBriefInput = Schema.Struct({
  ...BotGet.fields,
  revision: PositiveInt,
  projectIds: Schema.Array(ProjectId).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
  /** Where the times are shown. Without it the client uses its own time-zone rules. */
  timeZone: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160))),
});
export type BotBriefInput = typeof BotBriefInput.Type;

export const BotBriefItem = Schema.Struct({
  projectId: ProjectId,
  threadId: ThreadId,
  title: Schema.String.check(Schema.isMaxLength(160)),
  reason: Schema.Literals([
    "approval",
    "question",
    "attention",
    "failed",
    "checks",
    "review",
    "stale",
  ]),
  updatedAt: IsoDateTime,
});
export type BotBriefItem = typeof BotBriefItem.Type;

export const BotBriefResult = Schema.Struct({
  observedAt: IsoDateTime,
  items: Schema.Array(BotBriefItem).check(Schema.isMaxLength(3)),
  total: NonNegativeInt,
  working: NonNegativeInt,
  unavailable: Schema.Array(ProjectId),
  hostOffsetsMs: Schema.optionalKey(Schema.Record(IsoDateTime, Schema.Int)),
});
export type BotBriefResult = typeof BotBriefResult.Type;
