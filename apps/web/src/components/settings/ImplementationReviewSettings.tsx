import type { ImplementationReviewer } from "@t3tools/contracts";
import { resolveImplementationReviewer } from "@t3tools/shared/implementationReview";
import { createModelSelection, pickModelSelection } from "@t3tools/shared/model";
import { useGT } from "gt-react";

import {
  implementationReviewDestinationLabel,
  useImplementationReviewers,
} from "../../implementationReviewers";
import { useEnvironmentProviders } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { TraitsPicker } from "../chat/TraitsPicker";
import { Button } from "../ui/button";
import { useSettingsScope } from "./SettingsScopeContext";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedModelDisabledReason } from "./useScopedModelAvailability";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";

const SETTING_KEY = "implementationReviewModelSelection";

/** Approves one provider, model and address to review a project's finished implementation tasks. */
export function ImplementationReviewSettings() {
  const gt = useGT();
  const { id, title } = useSearchableSetting()("implementation-review");
  const { target } = useSettingsScope();
  return (
    <SettingsSection id={id} title={title}>
      {(target?.projectId ?? null) === null ? (
        // The approval names what may leave one project, so there is no value for all of them.
        <SettingsRow
          title={gt("Automatic review")}
          description={gt(
            "Another provider can review finished implementation tasks. Choose a project above to approve one for it.",
          )}
          control={<span className="text-xs text-muted-foreground">{gt("Set per project")}</span>}
        />
      ) : (
        <ProjectReviewerRow />
      )}
    </SettingsSection>
  );
}

function ProjectReviewerRow() {
  const gt = useGT();
  const { environment, target } = useSettingsScope();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const mixed = useScopedSettingsMixed([SETTING_KEY]);
  const providersByEnvironment = useEnvironmentProviders();
  const environmentId = environment?.environmentId ?? null;
  const projectId = target?.projectId ?? null;
  const saved = projectId === null ? null : resolveImplementationReviewer(settings, projectId);
  const reviewers = useImplementationReviewers({
    environmentId,
    projectId,
    settings,
    providers:
      (environmentId === null ? undefined : providersByEnvironment.get(environmentId)) ??
      EMPTY_SERVER_PROVIDERS,
    selection: saved,
  });
  const scopedReason = useScopedModelDisabledReason(settings, reviewers.entries, true);
  const disabledReason: typeof scopedReason = (instanceId, model) =>
    reviewers.disabledReason(instanceId, model) ?? scopedReason(instanceId, model);
  const entry = reviewers.entries.find((candidate) => candidate.instanceId === saved?.instanceId);
  const unusable =
    saved === null || mixed
      ? null
      : (disabledReason(saved.instanceId, saved.model) ??
        (entry === undefined ? gt("This provider is not available.") : null));
  const save = (value: ImplementationReviewer | null) => updateSettings({ [SETTING_KEY]: value });
  const active = saved !== null && !mixed ? saved : null;
  const moved = active === null || unusable !== null ? null : reviewers.moved;
  const address =
    active === null ? null : implementationReviewDestinationLabel(settings, moved ?? active);
  const shownInstanceId = active?.instanceId ?? reviewers.entries[0]?.instanceId;

  return (
    <SettingsRow
      serverScoped
      settingKeys={[SETTING_KEY]}
      mixed={mixed}
      title={gt("Automatic review")}
      description={gt(
        "Off until you choose a reviewer. When an implementation task finishes in its own worktree, its task text and changes go to this provider once. New files are included; files Git ignores are not. The reviewer has no tools and changes nothing. It skips tasks its own provider wrote.",
      )}
      status={
        unusable
          ? gt("{reason} Reviews do not run until you choose another reviewer.", {
              reason: unusable,
            })
          : moved !== null
            ? gt(
                "{provider} sends to {address}, which is not the address you approved. Reviews do not run until you approve it.",
                { provider: entry?.displayName ?? moved.instanceId, address: address ?? "" },
              )
            : address !== null
              ? gt("Sends to {address}.", { address })
              : reviewers.entries.length === 0
                ? gt(
                    "No provider here can review without tools. Turn on Claude or add a text generator first.",
                  )
                : null
      }
      control={
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
          {shownInstanceId === undefined ? null : (
            <ProviderModelPicker
              environmentId={environmentId}
              activeInstanceId={shownInstanceId}
              model={active?.model ?? ""}
              lockedProvider={null}
              instanceEntries={reviewers.entries}
              modelOptionsByInstance={reviewers.modelOptions}
              triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
              triggerAriaLabel={gt("Automatic reviewer")}
              {...(mixed
                ? { triggerLabel: gt("Mixed", { $context: "values differ across targets" }) }
                : active === null
                  ? { triggerLabel: gt("Choose a reviewer") }
                  : {})}
              getModelDisabledReason={disabledReason}
              onInstanceModelChange={(instanceId, model) =>
                save(reviewers.approve(pickModelSelection(active, instanceId, model)))
              }
            />
          )}
          {moved === null ? null : (
            <Button size="sm" variant="outline" onClick={() => save(moved)}>
              {gt("Approve address")}
            </Button>
          )}
          {active !== null && unusable === null && moved === null && entry ? (
            <TraitsPicker
              provider={entry.driverKind}
              models={entry.models}
              model={active.model}
              modelOptions={active.options ?? []}
              allowPromptInjectedEffort={false}
              triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
              onModelOptionsChange={(options) =>
                save(
                  reviewers.approve(createModelSelection(active.instanceId, active.model, options)),
                )
              }
            />
          ) : null}
          {saved !== null || mixed ? (
            <Button size="sm" variant="ghost" onClick={() => save(null)}>
              {gt("Turn off")}
            </Button>
          ) : null}
        </div>
      }
    />
  );
}
