import * as Schema from "effect/Schema";
import {
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ScopedThreadRef } from "./environment.ts";

export const LEAD_GOAL_LIMIT = 500;
export const LEAD_LINK_LIMIT = 100;
const Goal = TrimmedNonEmptyString.check(Schema.isMaxLength(LEAD_GOAL_LIMIT));

export const ThreadLead = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
  revision: PositiveInt,
  goal: Goal,
  completed: Schema.Boolean,
  linkedThreadIds: Schema.Array(ThreadId),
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
    Schema.Struct({ type: Schema.Literals(["complete", "reopen", "stop"]) }),
  ]),
});
export type ThreadLeadWrite = typeof ThreadLeadWrite.Type;

export class ThreadLeadError extends Schema.TaggedError<ThreadLeadError>()("ThreadLeadError", {
  reason: Schema.Literals(["conflict", "unavailable", "storage"]),
}) {}
