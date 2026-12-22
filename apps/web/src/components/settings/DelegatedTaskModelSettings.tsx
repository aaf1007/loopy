import { DELEGATED_TASK_ROLE_LABELS } from "@t3tools/client-runtime/state/subagent-display";
import {
  DELEGATED_TASK_MODEL_ROLES,
  DELEGATED_TASK_MODEL_SETTINGS,
  type DelegatedTaskModelRole,
  type ModelSelection,
} from "@t3tools/contracts";
import { createModelSelection, pickModelSelection } from "@t3tools/shared/model";
import { msg, useGT, useMessages } from "gt-react";

import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useEnvironmentProviders } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { TraitsPicker } from "../chat/TraitsPicker";
import { Switch } from "../ui/switch";
import { toastManager } from "../ui/toast";
import {
  providerNote,
  resolveDefaultModelSettingsPresentation,
} from "./ProjectDefaultsSettings.logic";
import { useSettingsScope } from "./SettingsScopeContext";
import {
  SETTINGS_PICKER_TRIGGER_CLASSNAME,
  SettingResetButton,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedModelDisabledReason } from "./useScopedModelAvailability";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";

const ROLE_DESCRIPTIONS: Record<DelegatedTaskModelRole, string> = {
  implementation: msg("Writing and changing code."),
  test: msg("Writing and running tests."),
  review: msg("Checking work that is already done."),
  research: msg("Reading code and gathering information."),
  design: msg("Planning an approach or an interface."),
};

export function DelegatedTaskModelSettings() {
  const { id, title } = useSearchableSetting()("delegated-task-models");
  return (
    <SettingsSection id={id} title={title}>
      <DelegatedTaskModelsIntro />
      {DELEGATED_TASK_MODEL_ROLES.map((role) => (
        <DelegatedTaskModelRow key={role} role={role} />
      ))}
    </SettingsSection>
  );
}

function DelegatedTaskModelsIntro() {
  const gt = useGT();
  return (
    <p className="max-w-2xl px-3 py-3 text-xs leading-normal text-pretty text-muted-foreground sm:px-4">
      {gt(
        "The model a subagent starts on when an agent delegates this kind of task. A model you name for one task wins. Off uses the parent thread's model.",
      )}
    </p>
  );
}

function DelegatedTaskModelRow({ role }: { readonly role: DelegatedTaskModelRole }) {
  const gt = useGT();
  const m = useMessages();
  const settingKey = DELEGATED_TASK_MODEL_SETTINGS[role];
  const { environment, target } = useSettingsScope();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const mixed = useScopedSettingsMixed([settingKey]);
  const providersByEnvironment = useEnvironmentProviders();
  const providers =
    (environment?.serverConfig
      ? providersByEnvironment.get(environment.environmentId)
      : undefined) ?? EMPTY_SERVER_PROVIDERS;
  const projectId = target?.projectId ?? null;
  const entries = providerInstanceEntriesFor(providers, settings, projectId);
  const modelDisabledReason = useScopedModelDisabledReason(settings, entries);

  const label = m(DELEGATED_TASK_ROLE_LABELS[role]);
  const saved = settings[settingKey];
  // Shown as saved even when it cannot run: the server refuses the task instead of substituting.
  const selection =
    saved ??
    resolveDefaultModelSettingsPresentation({ entries, providers, settings, projectId }, m)
      .selection;
  const entry = entries.find((candidate) => candidate.instanceId === selection?.instanceId);
  const unusable =
    saved === null || mixed
      ? null
      : entry?.enabled && entry.isAvailable
        ? modelDisabledReason(saved.instanceId, saved.model)
        : providerNote(entry, m);

  const save = (value: ModelSelection | null) => {
    const reason = value ? modelDisabledReason(value.instanceId, value.model) : null;
    if (reason) {
      toastManager.add({
        type: "error",
        title: gt("Delegated task model not saved"),
        description: reason,
      });
      return;
    }
    updateSettings({ [settingKey]: value });
  };

  return (
    <SettingsRow
      serverScoped
      settingKeys={[settingKey]}
      mixed={mixed}
      title={label}
      description={m(ROLE_DESCRIPTIONS[role])}
      status={
        unusable
          ? gt("{reason} These tasks fail to start until you choose another model.", {
              reason: unusable,
            })
          : null
      }
      resetAction={
        mixed || saved !== null ? (
          <SettingResetButton
            ariaLabel={gt("Reset {title} to default", { title: label })}
            onClick={() => save(null)}
          />
        ) : null
      }
      control={
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
          {selection && (saved !== null || mixed) ? (
            <ProviderModelPicker
              environmentId={environment?.environmentId ?? null}
              activeInstanceId={selection.instanceId}
              model={selection.model}
              lockedProvider={null}
              instanceEntries={entries}
              modelOptionsByInstance={getCustomModelOptionsByInstance(
                settings,
                providers,
                selection.instanceId,
                selection.model,
              )}
              triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
              triggerAriaLabel={gt("Model for {role} tasks", { role: label })}
              {...(mixed
                ? { triggerLabel: gt("Mixed", { $context: "values differ across targets" }) }
                : {})}
              getModelDisabledReason={modelDisabledReason}
              onInstanceModelChange={(instanceId, model) =>
                save(pickModelSelection(mixed ? null : saved, instanceId, model))
              }
            />
          ) : null}
          {saved !== null && !mixed && unusable === null && entry ? (
            <TraitsPicker
              provider={entry.driverKind}
              models={entry.models}
              model={saved.model}
              modelOptions={saved.options ?? []}
              allowPromptInjectedEffort={false}
              triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
              onModelOptionsChange={(options) =>
                save(createModelSelection(saved.instanceId, saved.model, options))
              }
            />
          ) : null}
          <Switch
            mixed={mixed}
            checked={!mixed && saved !== null}
            disabled={saved === null && !mixed && selection === null}
            onCheckedChange={(checked) => save(checked ? selection : null)}
            aria-label={gt("Use a separate model for {role} tasks", { role: label })}
          />
        </div>
      }
    />
  );
}
