import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { resolveProviderInstanceDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import { isManagedDriverAllowed } from "@t3tools/contracts";
import { useGT } from "gt-react-native";

import { ProviderIcon } from "../../components/ProviderIcon";
import { ListRow } from "../../components/ui/ListRow";
import { environmentPresentations } from "../../state/presentation";
import { SettingsSection } from "./components/SettingsSection";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";

/** Opens each provider's model list, one section per selected environment. */
export function ProviderModelsSections() {
  const gt = useGT();
  const navigation = useNavigation();
  const { selectedTargets } = useSettingsEnvironmentFilter();
  const providersByEnvironment = useAtomValue(environmentPresentations.providersByEnvironmentAtom);
  return selectedTargets.map(({ environmentId, label, serverConfig }) => {
    const { managedPolicy, settings } = serverConfig;
    const listed = (providersByEnvironment.get(environmentId) ?? []).filter(
      ({ driver, instanceId, models }) =>
        isManagedDriverAllowed(managedPolicy, driver) &&
        (models.length > 0 ||
          settings.favorites?.some((favorite) => favorite.provider === instanceId)),
    );
    if (listed.length === 0) return null;
    return (
      <SettingsSection
        key={environmentId}
        title={gt("Models on {environment}", { environment: label })}
        footer={gt("Choose which models the picker shows, and in what order.")}
      >
        {listed.map((provider) => {
          const hidden = new Set(
            settings.providerModelPreferences?.[provider.instanceId]?.hiddenModels,
          );
          const hiddenCount = provider.models.filter(
            (model) => !model.isCustom && hidden.has(model.slug),
          ).length;
          return (
            <ListRow
              key={provider.instanceId}
              leading={
                <ProviderIcon provider={provider.driver} iconUrl={provider.iconUrl} size={20} />
              }
              label={resolveProviderInstanceDisplayName(provider)}
              description={[
                gt("{count, plural, one {{count} model} other {{count} models}}", {
                  count: provider.models.length,
                }),
                hiddenCount > 0
                  ? gt("{count, plural, one {{count} hidden} other {{count} hidden}}", {
                      count: hiddenCount,
                    })
                  : null,
              ]
                .filter((part) => part !== null)
                .join(" · ")}
              onPress={() =>
                navigation.navigate("SettingsProviderModels", {
                  environmentId,
                  instanceId: provider.instanceId,
                })
              }
            />
          );
        })}
      </SettingsSection>
    );
  });
}
