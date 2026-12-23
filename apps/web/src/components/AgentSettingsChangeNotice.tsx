import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { resolveProviderInstanceDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  type AgentSettingsChange,
  AgentSettingsChangeError,
  type AgentSettingsChangeFailure,
  type AgentSettingsChangeField,
  type AgentSettingsChangeValue,
  type EnvironmentId,
  isUnknownUnionMember,
  type ServerProvider,
} from "@t3tools/contracts";
import { msg, useGT, useMessages } from "gt-react";
import * as Schema from "effect/Schema";

import { useProject, useThreadShell } from "../state/entities";
import { useEnvironmentProviders } from "../state/environments";
import { EMPTY_SERVER_PROVIDERS } from "../state/server";

const FIELD_LABELS: Record<string, string> = {
  title: msg("Name", { $context: "project name" }),
  workspaceRoot: msg("Folder", { $context: "project folder" }),
  defaultModelSelection: msg("Default model"),
  defaultThreadEnvMode: msg("New thread mode"),
  autoPull: msg("Automatically pull"),
  faviconPath: msg("Icon file"),
  projectIcon: msg("Icon", { $context: "project icon" }),
  scripts: msg("Actions"),
  trackedFolders: msg("Added folders"),
  pinnedAt: msg("Pinned", { $context: "whether the project is pinned" }),
  archivedAt: msg("Archived", { $context: "whether the project is archived" }),
  newWorktreesStartFromOrigin: msg("New worktrees start from remote"),
  enableProviderUpdateChecks: msg("Provider update checks"),
  backgroundActivity: msg("Background activity"),
  "sourceControlWritingStyle.mode": msg("Commit and pull request writing"),
  "sourceControlWritingStyle.customInstructions": msg("Custom instructions"),
  "sourceControlWritingStyle.followChangeRequestTemplates": msg("Follow pull request templates"),
};

const CHOICE_LABELS: Record<string, string> = {
  local: msg("Current checkout"),
  worktree: msg("New worktree"),
  balanced: msg("Balanced"),
  performance: msg("Performance"),
  "battery-saver": msg("Battery saver"),
  repo_conventions: msg("Repository conventions"),
  conventional_commits: msg("Conventional Commits"),
};

/** `custom` is a choice of two settings that name it differently. */
const CUSTOM_LABELS: Record<string, string> = {
  backgroundActivity: msg("Advanced", { $context: "background activity power profile" }),
  "sourceControlWritingStyle.mode": msg("Custom instructions"),
};

const FAILURES: Record<AgentSettingsChangeFailure, string> = {
  answered: msg("This change was already undone or kept."),
  project_missing: msg("The project was removed, so its settings can't be put back."),
  folder_unavailable: msg("The project's previous folder can't be used now."),
  managed: msg("Your organization manages this setting."),
  failed: msg("The settings could not be put back."),
};
const isChangeError = Schema.is(AgentSettingsChangeError);

/** Null for an environment's own settings, and for a target only a newer client knows. */
const changedProject = (target: AgentSettingsChange["target"]) =>
  isUnknownUnionMember(target) || target.type !== "project" ? null : target;

export function AgentSettingsChangeTitle({
  target,
  environmentId,
  environmentLabel,
}: {
  readonly target: AgentSettingsChange["target"];
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
}) {
  const gt = useGT();
  const changed = changedProject(target);
  const project = useProject(
    changed === null ? null : { environmentId, projectId: changed.projectId },
  );
  return changed !== null
    ? gt("An agent changed settings for {project}", { project: project?.title ?? changed.title })
    : gt("An agent changed settings on {environment}", { environment: environmentLabel });
}

function useDescribeValue(environmentId: EnvironmentId) {
  const gt = useGT();
  const messages = useMessages();
  const providers: ReadonlyArray<ServerProvider> =
    useEnvironmentProviders().get(environmentId) ?? EMPTY_SERVER_PROVIDERS;
  return (field: string, value: AgentSettingsChangeValue): string => {
    if (isUnknownUnionMember(value)) return gt("Update Loopy to see this value.");
    switch (value.type) {
      case "unset":
        return gt("Not set");
      case "toggle":
        return value.on
          ? gt("On", { $context: "setting value" })
          : gt("Off", { $context: "setting value" });
      case "text":
        return value.text;
      case "choice": {
        const label = value.value === "custom" ? CUSTOM_LABELS[field] : CHOICE_LABELS[value.value];
        return label === undefined ? value.value : messages(label);
      }
      case "model": {
        const provider = providers.find(({ instanceId }) => instanceId === value.instanceId);
        const name = provider?.models.find(({ slug }) => slug === value.model)?.name;
        return `${name ?? value.model} (${provider ? resolveProviderInstanceDisplayName(provider) : value.instanceId})`;
      }
      case "list": {
        if (value.total === 0) return gt("None", { $context: "empty list of settings" });
        const items = value.items.join(", ");
        const more = value.total - value.items.length;
        return more > 0 ? gt("{items} and {more} more", { items, more }) : items;
      }
      case "hidden-text":
        return gt("{count, plural, one {{count} character} other {{count} characters}}", {
          count: value.characters,
        });
    }
  };
}

function useHiddenChange({ field, editedItems = [] }: AgentSettingsChangeField): string {
  const gt = useGT();
  if (field === "defaultModelSelection") return gt("The model's options changed too.");
  return editedItems.length > 0
    ? gt("Details not shown here changed for: {items}", { items: editedItems.join(", ") })
    : gt("Details not shown here changed.");
}

function ChangedField({
  field,
  describe,
}: {
  readonly field: AgentSettingsChangeField;
  readonly describe: ReturnType<typeof useDescribeValue>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const hiddenChange = useHiddenChange(field);
  const label = FIELD_LABELS[field.field];
  return (
    <span role="listitem" className="flex min-w-0 flex-col">
      <span className="font-medium text-foreground">
        {label === undefined ? field.field : messages(label)}
      </span>
      <span className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2">
        <span>{gt("Before", { $context: "value before an agent changed it" })}</span>
        <span className="wrap-anywhere text-foreground">{describe(field.field, field.before)}</span>
        <span>{gt("After", { $context: "value after an agent changed it" })}</span>
        <span className="wrap-anywhere text-foreground">{describe(field.field, field.after)}</span>
      </span>
      {field.hiddenChange ? <span>{hiddenChange}</span> : null}
      {field.changedSince ? (
        <span className="text-warning">{gt("Not undone because it changed again since.")}</span>
      ) : null}
    </span>
  );
}

/** What an agent changed, and why the last Undo or Keep did not settle it. */
export function AgentSettingsChangeDescription({
  change,
  environmentId,
  environmentLabel,
  failure,
}: {
  readonly change: AgentSettingsChange;
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly failure: unknown;
}) {
  const gt = useGT();
  const messages = useMessages();
  const describe = useDescribeValue(environmentId);
  const { target, olderDropped } = change;
  const source = isUnknownUnionMember(change.source) ? null : change.source;
  const thread = useThreadShell(
    source?.type === "thread" ? { environmentId, threadId: source.threadId } : null,
  );
  const agent = source?.type === "client" ? source.label : thread?.title;
  return (
    // A toast's description is a paragraph, which can only hold inline elements.
    <span className="flex flex-col gap-2 text-xs">
      {agent ? (
        <span className="wrap-anywhere">
          {changedProject(target) !== null
            ? gt("From “{agent}” on {environment}", { agent, environment: environmentLabel })
            : gt("From “{agent}”", { agent })}
        </span>
      ) : null}
      <span role="list" className="flex max-h-64 flex-col gap-2 overflow-y-auto">
        {change.fields.map((field) => (
          <ChangedField key={field.field} field={field} describe={describe} />
        ))}
      </span>
      {olderDropped ? (
        <span>
          {gt(
            "{count, plural, one {{count} older change} other {{count} older changes}} can no longer be undone here.",
            { count: olderDropped },
          )}
        </span>
      ) : null}
      {failure === null ? null : (
        <span role="alert" className="text-destructive">
          {isChangeError(failure)
            ? messages(FAILURES[failure.reason])
            : (thrownErrorMessage(failure, messages) ?? gt("An error occurred."))}
        </span>
      )}
    </span>
  );
}
