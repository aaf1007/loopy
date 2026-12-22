import { useAtomValue } from "@effect/atom-react";
import { useNavigation, usePreventRemove, type StaticScreenProps } from "@react-navigation/native";
import type { ModelSelection, ServerSettings } from "@t3tools/contracts";
import { createModelSelection } from "@t3tools/shared/model";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow as SettingsActionRow } from "../../components/ui/ListActionRow";
import { buildModelOptions, groupByProvider, type ModelOption } from "../../lib/modelOptions";
import { resolveProviderOptionDescriptors } from "../../lib/providerOptions";
import { environmentPresentations } from "../../state/presentation";
import { ThreadSettingsPickerScreen } from "../threads/ThreadSettingsSheet";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import {
  describeSavedModel,
  environmentWithoutModel,
  modelConfig,
  type DefaultModelSetting,
} from "./defaultModels";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";
import {
  planMobileScopedSettingsPatch,
  resolveMobileSettingsTargets,
  uniformMobileSetting,
  type ScopedMobileSettingsTarget,
} from "./settings-scoped-server";
import { useSettingsWriter } from "./useSettingsWriter";

/** The Threads page owns these writes, so they share its queue and its project override reset. */
export function DefaultModelSections(props: {
  readonly targets: readonly ScopedMobileSettingsTarget[];
  readonly projectSelected: boolean;
  readonly isMixed: (key: keyof ServerSettings) => boolean;
  readonly managed: (key: string) => string | undefined;
  readonly disabledFor: (key: string) => boolean;
  readonly onClear: (setting: DefaultModelSetting) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const providers = useAtomValue(environmentPresentations.providersByEnvironmentAtom);
  const { targets, projectSelected } = props;

  const section = (
    setting: DefaultModelSetting,
    copy: {
      readonly title: string;
      readonly unset: string;
      readonly footer: string;
      readonly clear: string;
    },
  ) => {
    const mixed = props.isMixed(setting);
    const saved = mixed ? null : (targets[0]?.settings[setting] ?? null);
    const model = saved && targets[0] ? describeSavedModel(targets[0], providers, saved, m) : null;
    const disabled = props.disabledFor(setting);
    return (
      <SettingsSection
        title={copy.title}
        footer={props.managed(setting) ?? model?.unavailable ?? copy.footer}
      >
        <SettingsRow
          icon="brain"
          label={gt("Model")}
          value={
            mixed
              ? gt("Mixed", { $context: "values differ across targets" })
              : (model?.label ?? copy.unset)
          }
          disabled={disabled}
          onPress={() => navigation.navigate("SettingsDefaultModel", { setting })}
        />
        {targets.some((target) => target.settings[setting] !== null) ? (
          <SettingsActionRow
            icon="arrow.uturn.backward"
            label={copy.clear}
            disabled={disabled}
            onPress={() => props.onClear(setting)}
          />
        ) : null}
      </SettingsSection>
    );
  };

  return (
    <>
      {section("defaultModelSelection", {
        title: gt("Default model"),
        unset: gt("Automatic"),
        footer: projectSelected
          ? gt("Model for new threads in this project.")
          : gt("Default model for new threads. Projects can override it."),
        clear: gt("Choose the model automatically"),
      })}
      {/* Projects cannot override the fallback model. */}
      {projectSelected
        ? null
        : section("fallbackModelSelection", {
            title: gt("Fallback model"),
            unset: gt("None", { $context: "no fallback model" }),
            footer: gt("Used for new threads when the default model's provider is out of usage."),
            clear: gt("Remove fallback model"),
          })}
    </>
  );
}

export function DefaultModelPickerRouteScreen({
  route,
}: StaticScreenProps<{ readonly setting: DefaultModelSetting }>) {
  const gt = useGT();
  const navigation = useNavigation();
  const { setting } = route.params;
  const { selectedTargets, projectGroups, selectedProjectKey } = useSettingsEnvironmentFilter();
  const projectSelected = selectedProjectKey !== null;
  const targets = resolveMobileSettingsTargets(
    selectedTargets,
    projectSelected
      ? (projectGroups
          .find((group) => group.key === selectedProjectKey)
          ?.members.map((member) => member.project) ?? [])
      : null,
  );
  const providers = useAtomValue(environmentPresentations.providersByEnvironmentAtom);
  const writeSettings = useSettingsWriter();
  const [draft, setDraft] = useState<ModelSelection | null>(null);
  const [saving, setSaving] = useState(false);
  // The picker holds its own pending choice; a new key drops it so the saved model shows again.
  const [failures, setFailures] = useState(0);
  const writing = useRef(false);
  const queued = useRef<ModelSelection | null>(null);
  const closeWhenSaved = useRef(false);
  // A project's overrides are saved whole, so the Threads page must not plan a write over this one.
  usePreventRemove(saving, ({ data }) => {
    if (writing.current) closeWhenSaved.current = true;
    else navigation.dispatch(data.action);
  });

  const title = setting === "defaultModelSelection" ? gt("Default model") : gt("Fallback model");
  const target = targets[0];
  if (!target) {
    return (
      <SettingsScreen title={title}>
        <Text className="p-5 text-base text-foreground-muted">
          {gt("Use the filter above to select a connected environment.")}
        </Text>
      </SettingsScreen>
    );
  }

  const selected = draft ?? uniformMobileSetting(targets, setting);
  const models = buildModelOptions(
    modelConfig(target, providers),
    selected,
    undefined,
    target.projectId,
  );
  const selectedOption = models.find(
    (option) =>
      option.selection.instanceId === selected?.instanceId &&
      option.selection.model === selected.model,
  );

  const save = async (option: ModelOption, selection: ModelSelection, close: boolean) => {
    const environment = environmentWithoutModel(targets, providers, option);
    if (environment !== null) {
      Dialog.alert(
        setting === "defaultModelSelection"
          ? gt("Default model not saved")
          : gt("Fallback model not saved"),
        gt(
          "This model is unavailable on {environment}. Select that environment to choose its model separately.",
          { environment },
        ),
      );
      return;
    }
    setDraft(selection);
    queued.current = selection;
    if (close) closeWhenSaved.current = true;
    if (writing.current) return;
    writing.current = true;
    setSaving(true);
    let saved = true;
    while (queued.current !== null) {
      const next = queued.current;
      queued.current = null;
      saved = await writeSettings(
        targets,
        planMobileScopedSettingsPatch(targets, projectSelected, { [setting]: next }),
      );
    }
    writing.current = false;
    setSaving(false);
    if (!saved) {
      setDraft(null);
      setFailures((count) => count + 1);
    } else if (closeWhenSaved.current) navigation.goBack();
    closeWhenSaved.current = false;
  };

  return (
    <ThreadSettingsPickerScreen
      key={failures}
      title={title}
      environmentId={target.environment.environmentId}
      projectId={target.projectId}
      cwd={null}
      {...(selected ? { providerInstanceId: selected.instanceId } : {})}
      providerGroups={groupByProvider(models)}
      selectedModel={selected}
      prompt=""
      onPromptChange={() => {}}
      onSelectModel={(option) => {
        void save(option, option.selection, true);
        return false;
      }}
      optionDescriptors={resolveProviderOptionDescriptors({
        capabilities: selectedOption?.capabilities,
        selections: selected?.options,
      })}
      onUpdateOptionSelections={(options) => {
        if (!selected || !selectedOption) return;
        void save(
          selectedOption,
          createModelSelection(selected.instanceId, selected.model, options),
          false,
        );
      }}
      onClose={() => navigation.goBack()}
    />
  );
}
