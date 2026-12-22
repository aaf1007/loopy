import * as Schema from "effect/Schema";

import { IsoDateTime } from "./baseSchemas.ts";

export const DelegatedTaskRole = Schema.Literals([
  "implementation",
  "research",
  "review",
  "design",
  "test",
  "general",
]);
export type DelegatedTaskRole = typeof DelegatedTaskRole.Type;

/** What picked a delegated task's model when it was requested: the call itself, or what it left open. */
export const DelegatedTaskModelSource = Schema.Literals([
  "requested",
  "project",
  "environment",
  "parent",
]);
export type DelegatedTaskModelSource = typeof DelegatedTaskModelSource.Type;

/**
 * The setting that holds each role's default model. One key per role, because a project override
 * replaces its whole key. `general` says nothing about the work, so it always inherits.
 */
export const DELEGATED_TASK_MODEL_SETTINGS = {
  implementation: "delegatedImplementationModelSelection",
  test: "delegatedTestModelSelection",
  review: "delegatedReviewModelSelection",
  research: "delegatedResearchModelSelection",
  design: "delegatedDesignModelSelection",
} as const satisfies Record<Exclude<DelegatedTaskRole, "general">, string>;

export type DelegatedTaskModelRole = keyof typeof DELEGATED_TASK_MODEL_SETTINGS;
export type DelegatedTaskModelSettingKey =
  (typeof DELEGATED_TASK_MODEL_SETTINGS)[DelegatedTaskModelRole];

export const DELEGATED_TASK_MODEL_ROLES = Object.keys(
  DELEGATED_TASK_MODEL_SETTINGS,
) as ReadonlyArray<DelegatedTaskModelRole>;

const DELEGATED_TASK_MODEL_SETTING_KEYS: ReadonlySet<string> = new Set(
  Object.values(DELEGATED_TASK_MODEL_SETTINGS),
);
export const isDelegatedTaskModelSettingKey = (key: string): key is DelegatedTaskModelSettingKey =>
  DELEGATED_TASK_MODEL_SETTING_KEYS.has(key);

export const delegatedTaskModelFields = <Field>(
  field: Field,
): Record<DelegatedTaskModelSettingKey, Field> => ({
  delegatedImplementationModelSelection: field,
  delegatedTestModelSelection: field,
  delegatedReviewModelSelection: field,
  delegatedResearchModelSelection: field,
  delegatedDesignModelSelection: field,
});

export const DelegatedTaskRating = Schema.Literals(["accepted", "reworked", "rejected"]);
export type DelegatedTaskRating = typeof DelegatedTaskRating.Type;

/** What a person said about a finished task. Never derived from its status, usage or text. */
export const DelegatedTaskFeedback = Schema.Struct({
  rating: DelegatedTaskRating,
  ratedAt: IsoDateTime,
});
export type DelegatedTaskFeedback = typeof DelegatedTaskFeedback.Type;
