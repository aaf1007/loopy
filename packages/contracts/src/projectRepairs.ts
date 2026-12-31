import * as Schema from "effect/Schema";
import { IsoDateTime, ProjectId, RunId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { type BotSummary, BotWriteResult } from "./bots.ts";
import { ChatImageAttachment } from "./chatAttachment.ts";
import { CheckoutRun } from "./checkout.ts";
import { ModelSelection } from "./modelSelection.ts";
import { OrchestrationV2RunStatus } from "./orchestrationV2.ts";
import { isProviderAvailable, type ServerProvider } from "./server.ts";
import { ApprovalDevice, FixOrigin } from "./privateFixes.ts";
import { ProjectCheck, ProjectObservation } from "./projectChecks.ts";

const { source: _source, ...image } = ChatImageAttachment.fields;
export const RepairProposal = Schema.Struct({
  origin: FixOrigin,
  projectId: ProjectId,
  worker: Schema.NullOr(BotWriteResult),
  modelSelection: ModelSelection,
  task: TrimmedNonEmptyString.check(Schema.isMaxLength(4000)),
  screenshot: Schema.NullOr(Schema.Struct(image)),
  check: Schema.NullOr(ProjectCheck),
});
export type RepairProposal = typeof RepairProposal.Type;
export const ProjectRepair = Schema.Struct({
  ...RepairProposal.fields,
  id: CheckoutRun.fields.id,
  createdAt: IsoDateTime,
  approvedByDevice: Schema.optionalKey(ApprovalDevice),
  expiresAt: IsoDateTime,
  projectTitle: Schema.String,
  workspaceRoot: Schema.String,
  workerName: Schema.NullOr(Schema.String),
  baseSha: CheckoutRun.fields.baseSha,
  identity: CheckoutRun.fields.revision,
  providerRevision: CheckoutRun.fields.revision,
  worktreePath: Schema.NullOr(Schema.String),
  before: Schema.NullOr(ProjectObservation),
  lastCheck: Schema.optionalKey(ProjectObservation),
  /** The passing file the user chose to keep. Cleared once a later check sees another version. */
  kept: Schema.optionalKey(ProjectObservation),
  /** The project commands and bot tools in place for the latest file check. */
  conditions: Schema.optionalKey(CheckoutRun.fields.revision),
  phase: Schema.Literals(["pending", "starting", "launched", "interrupted", "dismissed"]),
  threadId: Schema.NullOr(ThreadId),
  runId: Schema.NullOr(RunId),
});
export type ProjectRepair = typeof ProjectRepair.Type;

const {
  providerRevision: _providerRevision,
  identity: _identity,
  conditions: _conditions,
  ...publicFields
} = ProjectRepair.fields;
export const RepairItem = Schema.Struct({
  job: Schema.Union([
    Schema.Struct(publicFields),
    Schema.Struct({
      phase: Schema.Literal("restricted"),
      hiddenResult: Schema.optionalKey(Schema.Literals(["worker", "access"])),
      id: ProjectRepair.fields.id,
      createdAt: IsoDateTime,
    }),
  ]),
  status: Schema.NullOr(OrchestrationV2RunStatus),
});
export type RepairItem = typeof RepairItem.Type;

export const RepairAction = Schema.Union([
  Schema.Struct({ action: Schema.Literal("propose"), request: RepairProposal }),
  Schema.Struct({
    action: Schema.Literals(["approve", "dismiss", "stop", "check"]),
    id: ProjectRepair.fields.id,
  }),
  Schema.Struct({
    action: Schema.Literal("keep"),
    tested: ProjectObservation,
    id: ProjectRepair.fields.id,
  }),
]);
export type RepairAction = typeof RepairAction.Type;
export const RepairReceipt = Schema.Struct({
  id: ProjectRepair.fields.id,
  observation: Schema.optionalKey(ProjectObservation),
});
export type RepairReceipt = typeof RepairReceipt.Type;

export function supportsRepair(provider: ServerProvider, model: string | undefined, dev: boolean) {
  if (
    !provider.enabled ||
    !provider.installed ||
    !isProviderAvailable(provider) ||
    provider.supportedRuntimeModes?.includes("approval-required") === false ||
    provider.status !== "ready" ||
    !provider.models.length ||
    (model !== undefined && !provider.models.some((m) => m.slug === model))
  )
    return false;
  if (provider.instanceId === "devReplay" && provider.driver === "acpRegistry") return dev;
  return (
    (provider.driver === "codex" || provider.driver === "claudeAgent") &&
    provider.auth.status === "authenticated"
  );
}

export function repairRunActive(status: OrchestrationV2RunStatus | null) {
  return (
    status !== null && ["preparing", "queued", "starting", "running", "waiting"].includes(status)
  );
}

export function repairJobStatus(
  { job, status }: RepairItem,
  { expired }: { expired: boolean },
): NonNullable<BotSummary["repair"]>["status"] | null {
  if (job.phase === "restricted" || job.phase === "dismissed") return null;
  if (job.phase === "pending") return expired ? "expired" : "approval";
  if (job.phase === "starting") return "working";
  if (job.phase === "interrupted") return "interrupted";
  if (status === "waiting") return "waiting";
  if (repairRunActive(status)) return "working";
  if (status === "completed") {
    if (!job.lastCheck) return "repairDone";
    return job.lastCheck.passed ? "filePassed" : "fileFailed";
  }
  return status === "failed" ? "repairFailed" : "stopped";
}
