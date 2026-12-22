import type { DelegatedTaskReserve, ModelSelection } from "@t3tools/contracts";
import { createModelSelection, pickModelSelection } from "@t3tools/shared/model";
import {
  accountReservePercent,
  readSubscription,
  subscriptionCapacity,
} from "@t3tools/shared/subscriptionReserve";
import * as Record from "effect/Record";
import { msg, useGT, useMessages } from "gt-react";
import { ArrowDownIcon, ArrowUpIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import type { MessageResolver } from "../../i18n/messages";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useEnvironmentProviders } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { TraitsPicker } from "../chat/TraitsPicker";
import { Button } from "../ui/button";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "../ui/number-field";
import { Switch } from "../ui/switch";
import {
  providerNote,
  resolveDefaultModelSettingsPresentation,
} from "./ProjectDefaultsSettings.logic";
import { useSettingsScope } from "./SettingsScopeContext";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedModelDisabledReason } from "./useScopedModelAvailability";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";

const SETTING_KEYS = ["delegatedTaskReserve"] as const;
const NOT_CONFIGURED: DelegatedTaskReserve = { enabled: false, accounts: {}, fallbacks: [] };

const describeLimits = (
  windows: ReadonlyArray<{ readonly label: string; readonly usedPercent: number }>,
  resolve: MessageResolver,
) =>
  windows
    .map(({ label, usedPercent }) =>
      resolve(msg("{label}: {left}% left", { label, left: Math.round(100 - usedPercent) })),
    )
    .join(" · ");

/** Accounts belong to an environment, so a project has nothing of its own to set here. */
export function DelegatedTaskReserveSettings() {
  const gt = useGT();
  const { scope } = useSettingsScope();
  const searchable = useSearchableSetting()("subscription-reserve");
  const saved = useScopedSettings((settings) => settings.delegatedTaskReserve);
  const updateSettings = useUpdateScopedSettings();
  const mixed = useScopedSettingsMixed(SETTING_KEYS);
  if (scope.kind === "project" || scope.kind === "checkout") return null;

  const reserve = saved ?? NOT_CONFIGURED;
  const save = (change: Partial<DelegatedTaskReserve>) =>
    updateSettings({ delegatedTaskReserve: { ...reserve, ...change } });
  return (
    <SettingsSection id={searchable.id} title={searchable.title}>
      <SettingsRow
        serverScoped
        settingKeys={SETTING_KEYS}
        mixed={mixed}
        title={gt("Keep a reserve from delegated tasks")}
        description={gt(
          "When an account is down to its reserve, a new delegated task starts on the first fallback below that has room. Tasks that name a model and work already running stay where they are.",
        )}
        status={
          mixed
            ? gt("These environments have different reserves. Choose one environment to edit it.")
            : null
        }
        control={
          <Switch
            mixed={mixed}
            disabled={mixed}
            checked={!mixed && reserve.enabled}
            onCheckedChange={(enabled) => save({ enabled })}
            aria-label={gt("Keep a reserve from delegated tasks")}
          />
        }
      />
      {reserve.enabled && !mixed ? <ReserveDetails reserve={reserve} save={save} /> : null}
    </SettingsSection>
  );
}

function ReserveDetails({
  reserve,
  save,
}: {
  readonly reserve: DelegatedTaskReserve;
  readonly save: (change: Partial<DelegatedTaskReserve>) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environment } = useSettingsScope();
  const settings = useScopedSettings();
  const providersByEnvironment = useEnvironmentProviders();
  const now = Date.parse(`${useNowMinute()}:00.000Z`);
  const providers =
    (environment ? providersByEnvironment.get(environment.environmentId) : undefined) ??
    EMPTY_SERVER_PROVIDERS;
  const entries = providerInstanceEntriesFor(providers, settings, null);
  const modelDisabledReason = useScopedModelDisabledReason(settings, entries);
  const { accounts, fallbacks } = reserve;

  const accountRows = entries.flatMap((entry) => {
    const provider = providers.find((candidate) => candidate.instanceId === entry.instanceId);
    const reading = readSubscription(provider, now);
    const percent = accounts[entry.instanceId] ?? 0;
    if (percent === 0 && (!entry.enabled || reading.status === "unreported")) return [];
    return [
      {
        instanceId: entry.instanceId,
        name: entry.displayName,
        percent,
        usage:
          reading.status === "current"
            ? describeLimits(reading.windows, m)
            : gt("Usage unknown. Delegated tasks stay on this account until it can be read."),
      },
    ];
  });

  const fallbackNote = (selection: ModelSelection): string | null => {
    const entry = entries.find((candidate) => candidate.instanceId === selection.instanceId);
    const reason =
      entry?.enabled && entry.isAvailable
        ? modelDisabledReason(selection.instanceId, selection.model)
        : providerNote(entry, m);
    if (reason) return gt("{reason} Skipped until that changes.", { reason });
    const capacity = subscriptionCapacity({
      provider: providers.find((candidate) => candidate.instanceId === selection.instanceId),
      model: selection.model,
      reservePercent: accountReservePercent(accounts, providers, selection.instanceId),
      now,
    });
    switch (capacity.status) {
      case "available":
        return null;
      case "reserved":
        return gt("{limit} has {left}% left. Skipped until it resets.", {
          limit: capacity.limit.label,
          left: capacity.limit.remainingPercent,
        });
      case "stale":
        return gt("Usage unknown. Skipped until it can be read.");
      case "unreported":
        return gt("No subscription limit is reported for this model, so it is never used.");
    }
  };

  const saveFallback = (index: number, selection: ModelSelection) =>
    save({ fallbacks: fallbacks.with(index, selection) });
  const move = (index: number, by: -1 | 1) =>
    save({
      fallbacks: fallbacks.with(index, fallbacks[index + by]!).with(index + by, fallbacks[index]!),
    });
  const suggestion = resolveDefaultModelSettingsPresentation(
    { entries, providers, settings, projectId: null },
    m,
  ).selection;

  return (
    <>
      {accountRows.map(({ instanceId, name, percent, usage }) => (
        <SettingsRow
          key={instanceId}
          serverScoped
          managedPaths={SETTING_KEYS}
          title={name}
          description={usage}
          control={
            <ReservePercentField
              label={gt("Percent of {account} to keep", { account: name })}
              value={percent}
              onCommit={(next) =>
                save({
                  accounts:
                    next === 0
                      ? Record.remove(accounts, instanceId)
                      : { ...accounts, [instanceId]: next },
                })
              }
            />
          }
        />
      ))}
      {fallbacks.map((selection, index) => {
        const entry = entries.find((candidate) => candidate.instanceId === selection.instanceId);
        const position = index + 1;
        return (
          <SettingsRow
            // A model can be listed twice, and moving one keeps no state worth following.
            // oxlint-disable-next-line react/no-array-index-key
            key={index}
            serverScoped
            managedPaths={SETTING_KEYS}
            title={`${gt("Fallback {position}", { position })} · ${entry?.displayName ?? selection.instanceId}`}
            description={fallbackNote(selection)}
            control={
              <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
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
                  triggerAriaLabel={gt("Model for fallback {position}", { position })}
                  getModelDisabledReason={modelDisabledReason}
                  onInstanceModelChange={(instanceId, model) =>
                    saveFallback(index, pickModelSelection(selection, instanceId, model))
                  }
                />
                {entry ? (
                  <TraitsPicker
                    provider={entry.driverKind}
                    models={entry.models}
                    model={selection.model}
                    modelOptions={selection.options ?? []}
                    allowPromptInjectedEffort={false}
                    triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                    onModelOptionsChange={(options) =>
                      saveFallback(
                        index,
                        createModelSelection(selection.instanceId, selection.model, options),
                      )
                    }
                  />
                ) : null}
                <span className="flex items-center gap-0.5">
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    disabled={index === 0}
                    aria-label={gt("Move fallback {position} up", { position })}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUpIcon />
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    disabled={position === fallbacks.length}
                    aria-label={gt("Move fallback {position} down", { position })}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDownIcon />
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={gt("Remove fallback {position}", { position })}
                    onClick={() => save({ fallbacks: fallbacks.toSpliced(index, 1) })}
                  >
                    <XIcon />
                  </Button>
                </span>
              </div>
            }
          />
        );
      })}
      <SettingsRow
        serverScoped
        managedPaths={SETTING_KEYS}
        title={gt("Add a fallback")}
        description={gt(
          "Only subscriptions that report room are used, never API billing. When none has room, the task does not start and the agent asks you what to do.",
        )}
        control={
          suggestion ? (
            <ProviderModelPicker
              environmentId={environment?.environmentId ?? null}
              activeInstanceId={suggestion.instanceId}
              model={suggestion.model}
              lockedProvider={null}
              instanceEntries={entries}
              modelOptionsByInstance={getCustomModelOptionsByInstance(
                settings,
                providers,
                suggestion.instanceId,
                suggestion.model,
              )}
              triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
              triggerLabel={gt("Choose a model")}
              triggerAriaLabel={gt("Add a fallback")}
              getModelDisabledReason={modelDisabledReason}
              onInstanceModelChange={(instanceId, model) =>
                save({ fallbacks: [...fallbacks, createModelSelection(instanceId, model)] })
              }
            />
          ) : null
        }
      />
    </>
  );
}

function ReservePercentField({
  label,
  value,
  onCommit,
}: {
  readonly label: string;
  readonly value: number;
  readonly onCommit: (percent: number) => void;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState<number | null>(value);
  const [draftSource, setDraftSource] = useState(value);
  if (draftSource !== value) {
    setDraftSource(value);
    setDraft(value);
  }
  return (
    <div className="flex items-center gap-2">
      <NumberField
        size="sm"
        className="w-32"
        min={0}
        max={99}
        step={5}
        value={draft}
        onValueChange={setDraft}
        onValueCommitted={(committed) => {
          const next = Math.min(99, Math.max(0, Math.round(committed ?? 0)));
          setDraft(next);
          if (next !== value) onCommit(next);
        }}
      >
        <NumberFieldGroup>
          <NumberFieldDecrement aria-label={gt("Decrease")} />
          <NumberFieldInput aria-label={label} />
          <NumberFieldIncrement aria-label={gt("Increase")} />
        </NumberFieldGroup>
      </NumberField>
      <span aria-hidden className="text-xs text-muted-foreground">
        %
      </span>
    </div>
  );
}
