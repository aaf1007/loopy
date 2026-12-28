import * as Schema from "effect/Schema";
import { IsoDateTime, ProjectId, RunId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { BotWriteResult } from "./bots.ts";
import { ChatImageAttachment } from "./chatAttachment.ts";
import { CheckoutRun } from "./checkout.ts";
import { ModelSelection } from "./modelSelection.ts";
import { FixOrigin } from "./privateFixes.ts";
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
  expiresAt: IsoDateTime,
  projectTitle: Schema.String,
  workspaceRoot: Schema.String,
  workerName: Schema.NullOr(Schema.String),
  baseSha: CheckoutRun.fields.baseSha,
  identity: CheckoutRun.fields.revision,
  providerRevision: CheckoutRun.fields.revision,
  worktreePath: Schema.NullOr(Schema.String),
  before: Schema.NullOr(ProjectObservation),
  phase: Schema.Literals(["pending", "starting", "launched", "interrupted", "dismissed"]),
  threadId: Schema.NullOr(ThreadId),
  runId: Schema.NullOr(RunId),
});
export type ProjectRepair = typeof ProjectRepair.Type;
