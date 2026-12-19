import * as Schema from "effect/Schema";
import { PositiveInt, ProjectId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { StudioAutomation } from "./studio.ts";

const WorkflowId = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,128}$/));

/**
 * `inactive` never runs by itself. `active` runs the revision it was activated at. `changed` was
 * activated, but the workflow was saved, archived or lost its trigger since: it runs nothing
 * until it is activated again.
 */
export const StudioAutomationState = Schema.Literals(["inactive", "active", "changed"]);
export type StudioAutomationState = typeof StudioAutomationState.Type;

export const StudioAutomationItem = Schema.Struct({
  projectId: ProjectId,
  workflowId: WorkflowId,
  name: Schema.String,
  /** The saved revision, which activating pins. */
  revision: PositiveInt,
  archived: Schema.Boolean,
  /** The saved trigger; null when the workflow no longer has one. */
  trigger: Schema.NullOr(StudioAutomation),
  state: StudioAutomationState,
  activatedRevision: Schema.NullOr(PositiveInt),
  /** The model its runs use, chosen when it was activated. A run never falls back to another. */
  model: Schema.NullOr(ModelSelection),
  /** Only for clients that may operate it: the URL holds the hook's secret. */
  hook: Schema.optionalKey(
    Schema.Struct({ path: Schema.String, url: Schema.NullOr(Schema.String) }),
  ),
  nextRunAt: Schema.NullOr(Schema.String),
  lastRunId: Schema.NullOr(Schema.String),
  lastRunAt: Schema.NullOr(Schema.String),
  /** Why the last time it fired started no run. */
  lastError: Schema.NullOr(Schema.String),
});
export type StudioAutomationItem = typeof StudioAutomationItem.Type;

export const StudioAutomationList = Schema.Struct({
  /** Labs → Workflows. Off, nothing runs by itself and hooks answer as unknown. */
  enabled: Schema.Boolean,
  /** The server's IANA zone, which daily times are in. */
  timeZone: TrimmedNonEmptyString,
  items: Schema.Array(StudioAutomationItem),
});
export type StudioAutomationList = typeof StudioAutomationList.Type;

/** Without a project: every project of the environment. */
export const StudioAutomationListInput = Schema.Struct({
  projectId: Schema.optionalKey(ProjectId),
});
export type StudioAutomationListInput = typeof StudioAutomationListInput.Type;
export const StudioAutomationTarget = Schema.Struct({
  projectId: ProjectId,
  workflowId: WorkflowId,
});
export type StudioAutomationTarget = typeof StudioAutomationTarget.Type;
/** The revision the person saw, so a save made meanwhile is never activated unseen. */
export const StudioAutomationActivateInput = Schema.Struct({
  ...StudioAutomationTarget.fields,
  revision: PositiveInt,
});
export type StudioAutomationActivateInput = typeof StudioAutomationActivateInput.Type;
