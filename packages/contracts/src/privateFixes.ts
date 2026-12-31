import * as Schema from "effect/Schema";
import { IsoDateTime, PositiveInt, ProjectId, RunId, ThreadId } from "./baseSchemas.ts";
import { type BotCheckoutStatus, BotGet } from "./bots.ts";
import { BriefSourceRef } from "./briefApps.ts";
import { CheckoutRun, CheckoutEvidence, CheckoutSubtotal } from "./checkout.ts";

const Bot = Schema.Struct({ ...BotGet.fields, revision: PositiveInt });
const DraftId = Schema.String.check(Schema.isPattern(/^[\w.:@-]{1,256}$/));
const Home = Schema.Struct({ kind: Schema.Literal("home"), ...BotGet.fields });
const Thread = Schema.Struct({ kind: Schema.Literal("thread"), threadId: ThreadId });
const Draft = Schema.Struct({ kind: Schema.Literal("draft"), draftId: DraftId });

export const FixLocation = Schema.Union([Home, Thread, Draft]);
export type FixLocation = typeof FixLocation.Type;
// Older clients treat every restricted item as an active worker and show Stop.
export const RepairLocation = Schema.Union([
  Schema.Struct({ ...Home.fields, restrictedHistory: Schema.optionalKey(Schema.Boolean) }),
  Thread,
  Draft,
]);
export type RepairLocation = typeof RepairLocation.Type;
export const FixOrigin = Schema.Union([
  Schema.Struct({ ...Home.fields, revision: PositiveInt }),
  Schema.Struct({ ...Thread.fields, leadRevision: Schema.NullOr(PositiveInt) }),
  Draft,
]);
export type FixOrigin = typeof FixOrigin.Type;
export const fixLocationKey = (value: FixLocation) =>
  value.kind === "home"
    ? "home:" + value.id
    : value.kind === "thread"
      ? "thread:" + value.threadId
      : "draft:" + value.draftId;

// The worker receives a fixed reproducer. There is no free-form prompt, path or shell command on this wire.
export const FixProposal = Schema.Struct({
  origin: FixOrigin,
  projectId: ProjectId,
  source: Schema.Literals(["text", "screenshot", "support"]),
  guest: Schema.Literal(true),
  worker: Schema.NullOr(Bot),
  access: Schema.Literals(["repair", "inspect"]),
});
export type FixProposal = typeof FixProposal.Type;

const JobId = CheckoutRun.fields.id;
export const MorningLink = Schema.Struct({
  id: JobId,
  revision: PositiveInt,
  source: BriefSourceRef,
  entry: BriefSourceRef.fields.key,
  entryRevision: PositiveInt,
});
export type MorningLink = typeof MorningLink.Type;
const Reference = { jobId: JobId, revision: PositiveInt };
export const FixAction = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("propose"),
    ...FixProposal.fields,
    source: Schema.Literals(["text", "screenshot"]),
  }),
  Schema.Struct({
    action: Schema.Literals(["approve", "stop", "decline", "dismiss", "keep", "rerun", "repair"]),
    ...Reference,
  }),
]);
export type FixAction = typeof FixAction.Type;
export const FixTry = Schema.Struct({
  ...Reference,
  afterId: JobId,
  subtotalCents: CheckoutSubtotal,
});
export type FixTry = typeof FixTry.Type;
export const FixPreview = Schema.Struct({
  before: Schema.String,
  now: Schema.String,
  afterId: JobId,
});
export type FixPreview = typeof FixPreview.Type;

export const FixPhase = Schema.Literals([
  "proposed",
  "expired",
  "preparing",
  "checking",
  "repairing",
  "rechecking",
  "verified",
  "reproduced",
  "failed",
  "stale",
  "unavailable",
  "stopping",
  "stopped",
  "kept",
  "dismissed",
]);
export type FixPhase = typeof FixPhase.Type;
export const fixRunning = (phase: FixPhase) =>
  phase === "stopping" ||
  phase === "preparing" ||
  phase === "checking" ||
  phase === "repairing" ||
  phase === "rechecking";
export const ApprovalDevice = Schema.Literals(["desktop", "mobile", "tablet"]);
export type ApprovalDevice = typeof ApprovalDevice.Type;

export const FixJob = Schema.Struct({
  ...FixProposal.fields,
  ...Reference,
  phase: FixPhase,
  approvedByDevice: Schema.optionalKey(ApprovalDevice),
  assignment: Schema.optionalKey(MorningLink),
  preparedByPlan: Schema.optionalKey(Schema.Literal(true)),
  projectTitle: Schema.String,
  workspaceRoot: Schema.String,
  worktreePath: Schema.String,
  baseSha: CheckoutRun.fields.baseSha,
  workerName: Schema.NullOr(Schema.String),
  threadId: Schema.NullOr(ThreadId),
  runId: Schema.NullOr(RunId),
  baselineId: Schema.NullOr(JobId),
  afterId: Schema.NullOr(JobId),
  expiresAt: IsoDateTime,
  createdAt: Schema.optionalKey(IsoDateTime),
  lastCheck: Schema.optionalKey(
    Schema.Struct({
      revision: CheckoutRun.fields.revision,
      finishedAt: CheckoutRun.fields.finishedAt,
    }),
  ),
  /** The project commands and bot tools in place when the user kept this. */
  conditions: Schema.optionalKey(CheckoutRun.fields.revision),
  updatedAt: IsoDateTime,
  reason: Schema.NullOr(
    Schema.Literals([
      "unsupported",
      "workspace",
      "browser",
      "interrupted",
      "scope",
      "timeout",
      "check",
      "not_reproduced",
    ]),
  ),
});
export type FixJob = typeof FixJob.Type;
export const FixResult = Schema.Struct({
  job: FixJob,
  proof: Schema.NullOr(CheckoutEvidence),
  planInactive: Schema.optionalKey(Schema.Literal(true)),
});
export type FixResult = typeof FixResult.Type;

export function checkoutJobStatus({ job, proof }: FixResult): BotCheckoutStatus | null {
  if (job.phase === "stopping" && job.reason === "interrupted") return "failed";
  if (job.phase === "stopped" && job.reason === "interrupted") return "interrupted";
  if (fixRunning(job.phase)) return "working";
  switch (job.phase) {
    case "proposed":
      return "approval";
    case "verified":
    case "kept":
      return proof ? { passed: proof.after.passed } : "unavailable";
    case "failed":
    case "unavailable":
    case "expired":
    case "stale":
    case "stopped":
    case "reproduced":
      return job.phase;
    default:
      return null;
  }
}

export const FixReceipt = Schema.Struct(Reference);
export type FixReceipt = typeof FixReceipt.Type;
export const FixWorkRequest = Schema.Struct({ projectId: ProjectId });
export type FixWorkRequest = typeof FixWorkRequest.Type;
export const FixWorkItem = Schema.Struct({
  threadId: ThreadId,
  status: Schema.Literals(["checking", "review", "failed", "stale"]),
});
export type FixWorkItem = typeof FixWorkItem.Type;
export const FixFeed = Schema.Struct({ results: Schema.Array(FixResult) });
export type FixFeed = typeof FixFeed.Type;
