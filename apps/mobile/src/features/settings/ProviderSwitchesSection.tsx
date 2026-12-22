import { resolveProviderInstanceDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  isManagedDriverAllowed,
  isManagedSettingPath,
  resolveProjectProviderInstanceEnabled,
  type ServerProvider,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";

import { ProviderIcon } from "../../components/ProviderIcon";
import { disallowedProviderText } from "../../lib/modelOptions";
import { readEnvironmentScope } from "../../state/session";
import { SettingsProviderRow } from "./components/SettingsProviderRow";
import { SettingsSection } from "./components/SettingsSection";
import { planProviderSwitch, switchableProviders } from "./provider-switches";
import type { SettingsTarget } from "./settings-environment-filter";
import { useSettingsWriter } from "./useSettingsWriter";

export function ProviderSwitchesSection({
  environment,
  providers,
  canManage,
  projectSelected,
}: {
  readonly environment: SettingsTarget;
  readonly providers: readonly ServerProvider[];
  readonly canManage: boolean;
  readonly projectSelected: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const writeSettings = useSettingsWriter();
  const writeInFlight = useRef(false);
  const [saving, setSaving] = useState(false);
  const { environmentId } = environment;
  const { settings, managedPolicy } = environment.serverConfig;
  const rows = switchableProviders(providers, settings.providerInstances);
  if (rows.length === 0) return null;

  const setEnabled = async (provider: ServerProvider, enabled: boolean) => {
    if (writeInFlight.current || !readEnvironmentScope(environmentId, AuthProvidersManageScope)) {
      return;
    }
    writeInFlight.current = true;
    setSaving(true);
    await writeSettings(
      [{ environment }],
      [
        {
          environmentId,
          ...planProviderSwitch({
            settings,
            policy: managedPolicy,
            provider,
            enabled,
            canWriteSettings: readEnvironmentScope(environmentId, AuthSettingsWriteScope),
          }),
        },
      ],
    );
    writeInFlight.current = false;
    setSaving(false);
  };

  return (
    <SettingsSection
      title={environment.label}
      {...(projectSelected
        ? { footer: gt("Environment-wide setting. Select All projects to change it.") }
        : {})}
    >
      {rows.map((provider, index) => {
        const { instanceId, driver } = provider;
        const label = resolveProviderInstanceDisplayName({
          instanceId,
          driver,
          displayName: provider.displayName ?? settings.providerInstances[instanceId]?.displayName,
        });
        const enabled = resolveProjectProviderInstanceEnabled(settings, null, instanceId);
        const locked = isManagedSettingPath(managedPolicy, `providerInstances.${instanceId}`);
        const allowed = isManagedDriverAllowed(managedPolicy, driver);
        const description =
          locked && managedPolicy
            ? gt("Managed by {organization}.", { organization: managedPolicy.organization })
            : !allowed
              ? disallowedProviderText(managedPolicy?.organization, label, m)
              : !enabled
                ? gt("Turned off")
                : !provider.installed
                  ? gt("Not installed")
                  : provider.auth.status === "unauthenticated"
                    ? gt("Not signed in")
                    : provider.auth.status === "authenticated"
                      ? gt("Signed in")
                      : gt("Turned on");
        return (
          <SettingsProviderRow
            key={instanceId}
            icon={<ProviderIcon provider={driver} iconUrl={provider.iconUrl} size={18} />}
            label={label}
            description={description}
            ready={enabled && allowed && provider.status === "ready"}
            separated={index > 0}
            toggle={{
              accessibilityLabel: gt("Enable {provider}", { provider: label }),
              value: enabled,
              // A provider the policy refuses can still be turned off.
              disabled: !canManage || projectSelected || locked || saving || (!allowed && !enabled),
              onValueChange: (value) => void setEnabled(provider, value),
            }}
          />
        );
      })}
    </SettingsSection>
  );
}
