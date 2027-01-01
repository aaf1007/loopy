import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { ListChoiceRow } from "../../../../components/ui/ListChoiceRow";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../../../state/preferences";
import { useAtomCommand } from "../../../../state/use-atom-command";
import { SettingsSection } from "../../components/SettingsSection";
import { SettingsSwitchRow } from "../../components/SettingsSwitchRow";

export function BotAppearanceSection() {
  const gt = useGT();
  const save = useAtomCommand(saveMobilePreferences);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const display = AsyncResult.isSuccess(preferences)
    ? (preferences.value.botSidebar ?? "combined")
    : null;
  const separate = display !== null && display !== "combined";
  const options = [
    ["grouped", gt("Both groups")],
    ["bots", gt("Bots only")],
    ["agents", gt("Coding agents only")],
  ] as const;
  return (
    <SettingsSection
      title={gt("Bots and coding agents")}
      footer={gt("Your project chats and search results stay the same.")}
    >
      <SettingsSwitchRow
        label={gt("Separate bots and coding agents")}
        subtitle={gt("Group profiles at the top of Chats by type.")}
        value={separate}
        disabled={display === null}
        onValueChange={(on) => {
          void save({ botSidebar: on ? "grouped" : "combined" });
        }}
      />
      {separate &&
        options.map(([botSidebar, label]) => (
          <ListChoiceRow
            key={botSidebar}
            label={label}
            separated
            selected={display === botSidebar}
            onPress={() => {
              void save({ botSidebar });
            }}
          />
        ))}
    </SettingsSection>
  );
}
