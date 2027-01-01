import * as Schema from "effect/Schema";
import { IsoDateTime, PositiveInt, ProjectId } from "./baseSchemas.ts";
import { BriefSource, BriefSourceRef, BriefAppsResult } from "./briefApps.ts";
import { CheckoutRun } from "./checkout.ts";
import { FixOrigin, fixLocationKey } from "./privateFixes.ts";

export const sameMorningOwner = (a: FixOrigin, b: FixOrigin) =>
  fixLocationKey(a) === fixLocationKey(b) &&
  (a.kind === "home" && b.kind === "home"
    ? a.revision === b.revision
    : a.kind === "thread" &&
      b.kind === "thread" &&
      a.leadRevision !== null &&
      a.leadRevision === b.leadRevision);

const Id = CheckoutRun.fields.id;
const Ref = { id: Id, revision: PositiveInt };
const CheckoutSetup = Schema.optionalKey(CheckoutRun.fields.revision);
const Zone = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80));

export const MorningReview = Schema.Struct({
  ...Ref,
  owner: FixOrigin,
  projectId: ProjectId,
  projectTitle: Schema.String,
  workspaceRoot: Schema.String,
  baseSha: CheckoutRun.fields.baseSha,
  source: BriefSource,
  calendar: Schema.NullOr(BriefSource),
  timeZone: Zone,
  expiresAt: IsoDateTime,
  checkoutSetup: CheckoutSetup,
  activeSince: Schema.optionalKey(IsoDateTime),
  nextReportAt: Schema.optionalKey(IsoDateTime),
  hostOffsetsMs: Schema.optionalKey(Schema.Record(IsoDateTime, Schema.Int)),
  state: Schema.Literals(["review", "active", "paused", "revoked", "ended"]),
});
export type MorningReview = typeof MorningReview.Type;

export const MorningDecision = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("review"),
    owner: FixOrigin,
    projectId: ProjectId,
    source: BriefSourceRef,
    calendar: Schema.NullOr(BriefSourceRef),
    timeZone: Zone,
  }),
  Schema.Struct({
    ...Ref,
    checkoutSetup: CheckoutSetup,
    action: Schema.Literals(["confirm", "pause", "resume", "end", "revoke", "read"]),
  }),
  Schema.Struct({
    ...Ref,
    action: Schema.Literal("propose"),
    entry: BriefSourceRef.fields.key,
    entryRevision: PositiveInt,
  }),
]);
export type MorningDecision = typeof MorningDecision.Type;

export const MorningItem = Schema.Struct({
  entry: BriefSourceRef.fields.key,
  entryRevision: PositiveInt,
  title: Schema.String,
  at: IsoDateTime,
  due: Schema.NullOr(IsoDateTime),
  eligible: Schema.Boolean,
});
export type MorningItem = typeof MorningItem.Type;

export const MorningReport = Schema.Struct({
  observedAt: IsoDateTime,
  sourceVersion: Schema.String,
  preparation: Schema.optionalKey(Schema.Literals(["missed", "interrupted"])),
  brief: Schema.NullOr(BriefAppsResult),
  items: Schema.Array(MorningItem),
  meetings: Schema.Array(
    Schema.Struct({ entry: BriefSourceRef.fields.key, title: Schema.String, at: IsoDateTime }),
  ),
  limited: Schema.Boolean,
});
export type MorningReport = typeof MorningReport.Type;
export const MorningSnapshot = Schema.Struct({
  plan: Schema.NullOr(MorningReview),
  restricted: Schema.optionalKey(
    Schema.Struct({
      ...Ref,
      owner: FixOrigin,
      state: Schema.Literals(["active", "paused"]),
    }),
  ),
  report: Schema.NullOr(MorningReport),
});
export type MorningSnapshot = typeof MorningSnapshot.Type;
