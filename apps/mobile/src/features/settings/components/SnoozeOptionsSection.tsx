import {
  nextSnoozeOption,
  previewSnoozeOptions,
  sameSnoozeOptions,
  snoozeWeekdayName,
  sortSnoozeRows,
} from "@t3tools/client-runtime/state/snooze-options";
import { resolveSnoozePreset, snoozePresetId } from "@t3tools/client-runtime/state/thread-settled";
import {
  DEFAULT_SNOOZE_PRESETS,
  MAX_SNOOZE_PRESETS,
  type SnoozePresetSetting,
} from "@t3tools/contracts/settings";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRow } from "../../../components/ui/ListRow";
import { useNowMinuteMs } from "../../../lib/clock";
import { formatTimeOfDay } from "../../../lib/timeOfDay";
import { SettingsSection } from "./SettingsSection";
import { SnoozeOptionSheet } from "./SnoozeOptionSheet";

/** The snooze menu's options, soonest first. Each opens a sheet and saves once from there. */
export function SnoozeOptionsSection(props: {
  readonly options: ReadonlyArray<SnoozePresetSetting>;
  /** The selected environments disagree, so saving an unchanged option still writes to all. */
  readonly mixed: boolean;
  readonly disabled: boolean;
  readonly footer: string;
  readonly trailing: ReactNode;
  readonly onChange: (options: ReadonlyArray<SnoozePresetSetting>) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const now = new Date(useNowMinuteMs());
  const [editing, setEditing] = useState<{
    readonly option: SnoozePresetSetting;
    readonly isNew: boolean;
  } | null>(null);
  const { presets: rows, keys } = sortSnoozeRows(
    props.options,
    // The list can hold the same option twice, so the position tells those apart.
    props.options.map((option, index) => `${snoozePresetId(option)}:${index}`),
    now,
  );
  const previews = previewSnoozeOptions(rows, now, { locale }, m);
  const unlistedText = {
    passed: gt("Passed for today"),
    duplicate: gt("Duplicate of an option above"),
    "same-time": gt("Same time as an option above"),
  };
  const full = props.options.length >= MAX_SNOOZE_PRESETS;

  // The list can change on another client while the sheet is open, so find the option again.
  const replace = (option: SnoozePresetSetting, next: SnoozePresetSetting | null) => {
    const id = snoozePresetId(option);
    const index = props.options.findIndex((candidate) => snoozePresetId(candidate) === id);
    const rest = props.options.filter((_, candidate) => candidate !== index);
    props.onChange(
      next === null
        ? rest
        : index === -1
          ? [...rest, next]
          : props.options.map((candidate, at) => (at === index ? next : candidate)),
    );
  };

  return (
    <>
      <SettingsSection title={gt("Snooze options")} footer={props.footer} trailing={props.trailing}>
        {rows.length === 0 ? (
          <Text className="px-4 py-4 text-base text-foreground-muted">
            {gt("Menus offer only Custom…")}
          </Text>
        ) : null}
        {rows.map((option, index) => {
          const preview = previews[index]!;
          return (
            <View
              key={keys[index]}
              className={index > 0 ? "border-t border-border-subtle" : undefined}
            >
              <ListRow
                label={
                  option.kind === "after"
                    ? resolveSnoozePreset(option, now, undefined, m, locale)!.label
                    : option.day === "today"
                      ? gt("Today")
                      : option.day === "tomorrow"
                        ? gt("Tomorrow")
                        : snoozeWeekdayName(option.day, locale)
                }
                description={
                  preview.status !== "listed"
                    ? unlistedText[preview.status]
                    : option.kind === "at"
                      ? preview.preset.label
                      : preview.preset.whenLabel
                }
                {...(option.kind === "at" ? { detail: formatTimeOfDay(option.time) } : {})}
                disabled={props.disabled}
                onPress={() => setEditing({ option, isNew: false })}
              />
            </View>
          );
        })}
        <View className="border-t border-border-subtle">
          <ListActionRow
            label={gt("Add option")}
            {...(full
              ? { description: gt("Up to {count} options", { count: MAX_SNOOZE_PRESETS }) }
              : {})}
            disabled={props.disabled || full}
            onPress={() => setEditing({ option: nextSnoozeOption(props.options), isNew: true })}
          />
        </View>
        {props.mixed || !sameSnoozeOptions(props.options, DEFAULT_SNOOZE_PRESETS) ? (
          <View className="border-t border-border-subtle">
            <ListActionRow
              label={gt("Reset snooze options to default")}
              disabled={props.disabled}
              onPress={() => props.onChange(DEFAULT_SNOOZE_PRESETS)}
            />
          </View>
        ) : null}
      </SettingsSection>
      {editing ? (
        <SnoozeOptionSheet
          option={editing.option}
          isNew={editing.isNew}
          disabled={props.disabled}
          onClose={() => setEditing(null)}
          onSave={(next) => {
            setEditing(null);
            if (editing.isNew) props.onChange([...props.options, next]);
            else if (props.mixed || snoozePresetId(next) !== snoozePresetId(editing.option))
              replace(editing.option, next);
          }}
          onRemove={() => {
            setEditing(null);
            replace(editing.option, null);
          }}
        />
      ) : null}
    </>
  );
}
