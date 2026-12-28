import * as Schema from "effect/Schema";
import {
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  RunId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { BotSummary } from "./bots.ts";
import { OrchestrationV2RunStatus } from "./orchestrationV2.ts";
import { ProviderInstanceId } from "./providerInstance.ts";
import { ScopedThreadRef } from "./environment.ts";

export const LEAD_GOAL_LIMIT = 500;
export const LEAD_LINK_LIMIT = 100;
const Goal = TrimmedNonEmptyString.check(Schema.isMaxLength(LEAD_GOAL_LIMIT));

export const LEAD_TASK_LIMIT = 500;
const Task = TrimmedNonEmptyString.check(Schema.isMaxLength(LEAD_TASK_LIMIT));
const RequestId = Schema.String.check(Schema.isUUID());
const WorkerBot = Schema.Struct({
  id: BotSummary.fields.id,
  revision: PositiveInt,
});

const Assignment = Schema.Struct({
  task: Task,
  bot: Schema.NullOr(WorkerBot),
  instanceId: ProviderInstanceId,
  model: TrimmedNonEmptyString,
});

export const LeadAssignment = Schema.Struct({
  ...Assignment.fields,
  requestId: RequestId,
  launchFailed: Schema.optionalKey(Schema.Boolean),
  bot: Schema.NullOr(Schema.Struct({ ...WorkerBot.fields, name: BotSummary.fields.name })),
});

const LeadWorker = Schema.Struct({
  ...LeadAssignment.fields,
  threadId: Schema.NullOr(ThreadId),
  runId: Schema.NullOr(RunId),
  status: Schema.NullOr(OrchestrationV2RunStatus),
});
export type LeadWorker = typeof LeadWorker.Type;

export const ThreadLead = Schema.Struct({
  dailyCheck: BotSummary.fields.dailyCheck,
  threadId: ThreadId,
  projectId: ProjectId,
  revision: PositiveInt,
  goal: Goal,
  completed: Schema.Boolean,
  linkedThreadIds: Schema.Array(ThreadId),
  workers: Schema.optionalKey(Schema.Array(LeadWorker)),
});
export type ThreadLead = typeof ThreadLead.Type;

export const ThreadLeadSnapshot = Schema.Struct({
  revision: NonNegativeInt,
  leads: Schema.Array(ThreadLead),
});
export type ThreadLeadSnapshot = typeof ThreadLeadSnapshot.Type;

export const ThreadLeadWrite = Schema.Struct({
  thread: ScopedThreadRef,
  projectId: ProjectId,
  expectedRevision: NonNegativeInt,
  change: Schema.Union([
    Schema.Struct({
      type: Schema.Literals(["promote", "edit"]),
      goal: Goal,
      links: Schema.Array(ScopedThreadRef).check(Schema.isMaxLength(LEAD_LINK_LIMIT)),
    }),
    Schema.Struct({
      type: Schema.Literal("approveWorkers"),
      requestId: RequestId,
      tasks: Schema.Array(Assignment).check(Schema.isMinLength(2), Schema.isMaxLength(3)),
    }),
    Schema.Struct({ type: Schema.Literals(["complete", "reopen", "stop"]) }),
  ]),
});
export type ThreadLeadWrite = typeof ThreadLeadWrite.Type;

export class ThreadLeadError extends Schema.TaggedError<ThreadLeadError>()("ThreadLeadError", {
  reason: Schema.Literals(["conflict", "unavailable", "storage"]),
}) {}
