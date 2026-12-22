import {
  type AgentSettingsChangeField,
  type AgentSettingsChangeValue,
  AuthOrchestrationOperateScope,
  type AuthEnvironmentScope,
  AuthSettingsWriteScope,
  BackgroundActivitySettings,
  type ModelSelection,
  ProjectId,
  type ProjectIconOverride,
  type ServerSettings,
  type ServerSettingsPatch,
  SourceControlWritingStyleSettings,
  ThreadEnvMode,
} from "@t3tools/contracts";
import { normalizeServerBackgroundActivitySettings } from "@t3tools/shared/backgroundActivitySettings";
import { truncate } from "@t3tools/shared/String";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";

/** The settings `t3_environment_preferences_update` can change, one key per setting to undo. */
const Preferences = Schema.Struct({
  defaultThreadEnvMode: Schema.NullOr(ThreadEnvMode),
  newWorktreesStartFromOrigin: Schema.Boolean,
  enableProviderUpdateChecks: Schema.Boolean,
  // Persist only changes. Decoding with the settings file's defaults would add untouched keys
  // to both sides of Undo after a restart.
  backgroundActivity: BackgroundActivitySettings.to,
  "sourceControlWritingStyle.mode": SourceControlWritingStyleSettings.fields.mode.to,
  "sourceControlWritingStyle.customInstructions":
    SourceControlWritingStyleSettings.fields.customInstructions.to,
  "sourceControlWritingStyle.followChangeRequestTemplates":
    SourceControlWritingStyleSettings.fields.followChangeRequestTemplates.to,
});
type Preferences = typeof Preferences.Type;

const preferencesOf = (settings: ServerSettings): Preferences => ({
  defaultThreadEnvMode: settings.defaultThreadEnvMode,
  newWorktreesStartFromOrigin: settings.newWorktreesStartFromOrigin,
  enableProviderUpdateChecks: settings.enableProviderUpdateChecks,
  backgroundActivity: normalizeServerBackgroundActivitySettings(settings),
  "sourceControlWritingStyle.mode": settings.sourceControlWritingStyle.mode,
  "sourceControlWritingStyle.customInstructions":
    settings.sourceControlWritingStyle.customInstructions,
  "sourceControlWritingStyle.followChangeRequestTemplates":
    settings.sourceControlWritingStyle.followChangeRequestTemplates,
});

const preferencesPatch = (preferences: Partial<Preferences>): ServerSettingsPatch => {
  const {
    "sourceControlWritingStyle.mode": mode,
    "sourceControlWritingStyle.customInstructions": customInstructions,
    "sourceControlWritingStyle.followChangeRequestTemplates": followChangeRequestTemplates,
    ...rest
  } = preferences;
  const writingStyle = {
    ...(mode === undefined ? {} : { mode }),
    ...(customInstructions === undefined ? {} : { customInstructions }),
    ...(followChangeRequestTemplates === undefined ? {} : { followChangeRequestTemplates }),
  };
  return {
    ...rest,
    ...(Struct.keys(writingStyle).length === 0 ? {} : { sourceControlWritingStyle: writingStyle }),
  };
};

const ProjectSide = ProjectStore.ProjectSettings.mapFields(Struct.map(Schema.optionalKey));
const PreferencesSide = Preferences.mapFields(Struct.map(Schema.optionalKey));

/** What one agent call changed and what Undo puts back. `before` and `after` share their keys. */
export const AgentSettingsEdit = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("project"),
    projectId: ProjectId,
    title: Schema.String,
    before: ProjectSide,
    after: ProjectSide,
  }),
  Schema.Struct({
    type: Schema.Literal("environment"),
    before: PreferencesSide,
    after: PreferencesSide,
  }),
]);
export type AgentSettingsEdit = typeof AgentSettingsEdit.Type;
type ProjectEdit = Extract<AgentSettingsEdit, { readonly type: "project" }>;
export type EnvironmentEdit = Extract<AgentSettingsEdit, { readonly type: "environment" }>;

const changedKeys = <A extends object>(before: A, after: A) =>
  Struct.keys(before).filter((key) => !Equal.equals(before[key], after[key]));

/** Null when the update left every setting as it was. */
export const projectEdit = (
  projectId: ProjectId,
  before: ProjectStore.ProjectSettings,
  after: ProjectStore.ProjectSettings,
): ProjectEdit | null => {
  const keys = changedKeys(before, after);
  return keys.length === 0
    ? null
    : {
        type: "project",
        projectId,
        title: after.title,
        before: Struct.pick(before, keys),
        after: Struct.pick(after, keys),
      };
};

export const environmentEdit = (
  settingsBefore: ServerSettings,
  settingsAfter: ServerSettings,
): EnvironmentEdit | null => {
  const before = preferencesOf(settingsBefore);
  const after = preferencesOf(settingsAfter);
  const keys = changedKeys(before, after);
  return keys.length === 0
    ? null
    : {
        type: "environment",
        before: Struct.pick(before, keys),
        after: Struct.pick(after, keys),
      };
};

/** What puts back the settings that still hold the agent's value, and the ones that don't. */
export const environmentRestore = (edit: EnvironmentEdit, settings: ServerSettings) => {
  const current = preferencesOf(settings);
  const keys = Struct.keys(edit.before);
  const restorable = keys.filter((key) => Equal.equals(current[key], edit.after[key]));
  return {
    patch: restorable.length === 0 ? null : preferencesPatch(Struct.pick(edit.before, restorable)),
    changedSince: keys.filter(
      (key) => !restorable.includes(key) && !Equal.equals(current[key], edit.before[key]),
    ),
  };
};

/** The edit without the settings an Undo already put back. */
export const narrowEdit = (
  edit: AgentSettingsEdit,
  fields: ReadonlyArray<string>,
): AgentSettingsEdit => {
  const keep = <A extends object>(side: A) =>
    Struct.pick(
      side,
      Struct.keys(side).filter((key) => fields.includes(key)),
    );
  return edit.type === "project"
    ? { ...edit, before: keep(edit.before), after: keep(edit.after) }
    : { ...edit, before: keep(edit.before), after: keep(edit.after) };
};

/** What making the same edit by hand takes. */
export const scopesForEdit = (edit: AgentSettingsEdit): ReadonlyArray<AuthEnvironmentScope> =>
  edit.type === "environment"
    ? [AuthSettingsWriteScope]
    : edit.before.scripts === undefined
      ? [AuthOrchestrationOperateScope]
      : [AuthOrchestrationOperateScope, AuthSettingsWriteScope];

const MAX_TEXT = 300;
const MAX_ITEMS = 20;

const UNSET: AgentSettingsChangeValue = { type: "unset" };
const toggle = (on: boolean): AgentSettingsChangeValue => ({ type: "toggle", on });
const text = (value: string | null): AgentSettingsChangeValue =>
  value === null ? UNSET : { type: "text", text: truncate(value, MAX_TEXT) };
const choice = (value: string | null): AgentSettingsChangeValue =>
  value === null ? UNSET : { type: "choice", value };
const icon = (value: ProjectIconOverride | null) =>
  text(
    value === null
      ? null
      : value.kind === "emoji"
        ? value.emoji
        : `${value.kind === "lucide" ? value.name : value.text} (${value.color})`,
  );
const model = (value: ModelSelection | null): AgentSettingsChangeValue =>
  value === null
    ? UNSET
    : {
        type: "model",
        instanceId: value.instanceId,
        model: truncate(value.model, MAX_TEXT),
      };
/** Puts what only this side has first, so the items left out are the ones that didn't change. */
const list = (
  names: ReadonlyArray<string>,
  other: ReadonlyArray<string>,
): AgentSettingsChangeValue => ({
  type: "list",
  items: (names.length <= MAX_ITEMS
    ? names
    : [
        ...names.filter((name) => !other.includes(name)),
        ...names.filter((name) => other.includes(name)),
      ].slice(0, MAX_ITEMS)
  ).map((name) => truncate(name, MAX_TEXT)),
  total: names.length,
});

type Shown = Omit<AgentSettingsChangeField, "field" | "changedSince">;
type Show<A> = (before: A, after: A) => Shown;

const each =
  <A>(show: (value: A) => AgentSettingsChangeValue): Show<A> =>
  (before, after) => ({ before: show(before), after: show(after) });

/** Lists names, and says which kept their name while something unseen about them changed. */
const named =
  <A>(input: {
    readonly name: (item: A) => string;
    readonly same: (left: A, right: A) => boolean;
    readonly unseen: (item: A) => unknown;
  }): Show<ReadonlyArray<A>> =>
  (before, after) => {
    const names = [before.map(input.name), after.map(input.name)] as const;
    const edited = after.filter((item) => {
      const previous = before.find((entry) => input.same(entry, item));
      return previous !== undefined && !Equal.equals(input.unseen(previous), input.unseen(item));
    });
    return {
      before: list(names[0], names[1]),
      after: list(names[1], names[0]),
      ...(edited.length === 0
        ? {}
        : {
            hiddenChange: true,
            editedItems: edited
              .slice(0, MAX_ITEMS)
              .map((item) => truncate(input.name(item), MAX_TEXT)),
          }),
    };
  };

const SHOW_PROJECT: {
  readonly [K in keyof ProjectStore.ProjectSettings]: Show<ProjectStore.ProjectSettings[K]>;
} = {
  title: each(text),
  workspaceRoot: each(text),
  defaultModelSelection: (before, after) => ({
    before: model(before),
    after: model(after),
    ...(Equal.equals(before?.options ?? [], after?.options ?? []) ? {} : { hiddenChange: true }),
  }),
  defaultThreadEnvMode: each(choice),
  autoPull: each(toggle),
  faviconPath: each(text),
  projectIcon: each(icon),
  scripts: named({
    name: (script) => script.name,
    same: (left, right) => left.id === right.id || left.name === right.name,
    unseen: ({ name: _name, ...rest }) => rest,
  }),
  trackedFolders: named({
    name: (folder) => folder.path,
    same: (left, right) => left.path === right.path,
    unseen: (folder) => folder.name,
  }),
  pinnedAt: each((at) => toggle(at !== null)),
  archivedAt: each((at) => toggle(at !== null)),
};

const SHOW_PREFERENCES: { readonly [K in keyof Preferences]: Show<Preferences[K]> } = {
  defaultThreadEnvMode: each(choice),
  newWorktreesStartFromOrigin: each(toggle),
  enableProviderUpdateChecks: each(toggle),
  backgroundActivity: each((activity) => choice(activity.profile)),
  "sourceControlWritingStyle.mode": each(choice),
  "sourceControlWritingStyle.customInstructions": each((instructions) =>
    instructions === ""
      ? UNSET
      : { type: "hidden-text", characters: Array.from(instructions).length },
  ),
  "sourceControlWritingStyle.followChangeRequestTemplates": each(toggle),
};

const showSides = <A extends object>(
  show: { readonly [K in keyof A]: Show<A[K]> },
  before: Partial<A>,
  after: Partial<A>,
) =>
  (Struct.keys(show) as ReadonlyArray<keyof A & string>).flatMap((field) => {
    if (!(field in before) || !(field in after)) return [];
    const shown = show[field](before[field] as A[typeof field], after[field] as A[typeof field]);
    return [
      {
        field,
        ...shown,
        // The setting did change, so two equal sides mean the difference is out of sight.
        ...(Equal.equals(shown.before, shown.after) ? { hiddenChange: true } : {}),
      },
    ];
  });

/** The edit as clients see it: no command, model option or instruction text. */
export const showEdit = (edit: AgentSettingsEdit): ReadonlyArray<AgentSettingsChangeField> =>
  edit.type === "project"
    ? showSides(SHOW_PROJECT, edit.before, edit.after)
    : showSides(SHOW_PREFERENCES, edit.before, edit.after);
