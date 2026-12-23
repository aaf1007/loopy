import * as Schema from "effect/Schema";

import {
  ForwardCompatibleUnion,
  IsoDateTime,
  NonNegativeInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

export const AgentSettingsChangeId = TrimmedNonEmptyString.pipe(
  Schema.brand("AgentSettingsChangeId"),
);
export type AgentSettingsChangeId = typeof AgentSettingsChangeId.Type;

/**
 * One side of a change, safe to show. Commands, model options and instructions never leave the
 * server: their value says what is there, and the field says when something unseen changed.
 */
export const AgentSettingsChangeValue = ForwardCompatibleUnion(
  [
    Schema.Struct({ type: Schema.Literal("unset") }),
    Schema.Struct({ type: Schema.Literal("toggle"), on: Schema.Boolean }),
    /** A name, a path or an icon, clipped. */
    Schema.Struct({ type: Schema.Literal("text"), text: Schema.String }),
    /** One of a setting's fixed values, such as `worktree`. */
    Schema.Struct({ type: Schema.Literal("choice"), value: Schema.String }),
    Schema.Struct({
      type: Schema.Literal("model"),
      instanceId: ProviderInstanceId,
      model: Schema.String,
    }),
    /** Names only. `total` counts the ones left out too. */
    Schema.Struct({
      type: Schema.Literal("list"),
      items: Schema.Array(Schema.String),
      total: NonNegativeInt,
    }),
    Schema.Struct({ type: Schema.Literal("hidden-text"), characters: NonNegativeInt }),
  ],
  "type",
);
export type AgentSettingsChangeValue = typeof AgentSettingsChangeValue.Type;

export const AgentSettingsChangeField = Schema.Struct({
  /** The setting's key. A newer server can send one this client has no label for. */
  field: Schema.String,
  before: AgentSettingsChangeValue,
  after: AgentSettingsChangeValue,
  /** Something the values above leave out changed, such as a command or a model option. */
  hiddenChange: Schema.optionalKey(Schema.Boolean),
  /** The list items `hiddenChange` is about. */
  editedItems: Schema.optionalKey(Schema.Array(Schema.String)),
  /** The last Undo left this alone, because it no longer held the agent's value. */
  changedSince: Schema.optionalKey(Schema.Boolean),
});
export type AgentSettingsChangeField = typeof AgentSettingsChangeField.Type;

export const AgentSettingsChangeSource = ForwardCompatibleUnion(
  [
    Schema.Struct({ type: Schema.Literal("thread"), threadId: ThreadId }),
    Schema.Struct({ type: Schema.Literal("client"), label: Schema.String }),
  ],
  "type",
);
export type AgentSettingsChangeSource = typeof AgentSettingsChangeSource.Type;

export const AgentSettingsChangeTarget = ForwardCompatibleUnion(
  [
    /** `title` is the project's name when it changed; prefer its current one. */
    Schema.Struct({
      type: Schema.Literal("project"),
      projectId: ProjectId,
      title: Schema.String,
    }),
    Schema.Struct({ type: Schema.Literal("environment") }),
  ],
  "type",
);
export type AgentSettingsChangeTarget = typeof AgentSettingsChangeTarget.Type;

/** Settings one agent call changed, waiting for the user to undo or keep them. */
export const AgentSettingsChange = Schema.Struct({
  id: AgentSettingsChangeId,
  createdAt: IsoDateTime,
  source: AgentSettingsChangeSource,
  target: AgentSettingsChangeTarget,
  fields: Schema.Array(AgentSettingsChangeField),
  /** Older changes the server let go of to stay within its limit. They can't be undone here. */
  olderDropped: Schema.optionalKey(NonNegativeInt),
});
export type AgentSettingsChange = typeof AgentSettingsChange.Type;

/** Every pending change this session may answer, oldest first. Sent again whenever it changes. */
export const AgentSettingsChangeList = Schema.Array(AgentSettingsChange);
export type AgentSettingsChangeList = typeof AgentSettingsChangeList.Type;

export const AgentSettingsChangeInput = Schema.Struct({ changeId: AgentSettingsChangeId });
export type AgentSettingsChangeInput = typeof AgentSettingsChangeInput.Type;

export const AgentSettingsUndoResult = Schema.Struct({
  /** Settings left alone because they changed again; the change stays pending with them. */
  changedSince: NonNegativeInt,
});
export type AgentSettingsUndoResult = typeof AgentSettingsUndoResult.Type;

const AGENT_SETTINGS_CHANGE_FAILURES = {
  answered: "This change was already undone or kept.",
  project_missing: "The project was removed, so its settings can't be put back.",
  folder_unavailable: "The project's previous folder can't be used now.",
  managed: "Your organization manages this setting.",
  failed: "The settings could not be put back.",
} as const;

export const AgentSettingsChangeFailure = Schema.Literals([
  "answered",
  "project_missing",
  "folder_unavailable",
  "managed",
  "failed",
]);
export type AgentSettingsChangeFailure = typeof AgentSettingsChangeFailure.Type;

/** Carries no cause: it could quote the values the change hides. */
export class AgentSettingsChangeError extends Schema.TaggedError<AgentSettingsChangeError>()(
  "AgentSettingsChangeError",
  { reason: AgentSettingsChangeFailure },
) {
  override get message(): string {
    return AGENT_SETTINGS_CHANGE_FAILURES[this.reason];
  }
}
