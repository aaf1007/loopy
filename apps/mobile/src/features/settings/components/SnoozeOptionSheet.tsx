import { DateTimePicker } from "@expo/ui/community/datetime-picker";
import {
  SNOOZE_UNIT_MINUTES,
  snoozeWeekdayName,
  splitSnoozeMinutes,
  type SnoozeDurationUnit,
} from "@t3tools/client-runtime/state/snooze-options";
import { localSnoozeTime } from "@t3tools/client-runtime/state/thread-settled";
import {
  MAX_SNOOZE_PRESET_MINUTES,
  SnoozePresetDay,
  type SnoozePresetSetting,
} from "@t3tools/contracts/settings";
import { useGT, useLocale } from "gt-react-native";
import { useState } from "react";
import { Platform, Pressable, ScrollView, View } from "react-native";

import { AppText as Text, AppTextInput as TextInput } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { Chip } from "../../../components/ui/Chip";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListSection } from "../../../components/ui/ListSection";
import { SegmentedControl } from "../../../components/ui/SegmentedControl";
import { Sheet } from "../../../components/ui/Sheet";
import { formatTimeOfDay, timeOfDayDate } from "../../../lib/timeOfDay";

/** Both kinds keep their values, so switching between them and back loses nothing. */
interface Draft {
  readonly when: "after" | SnoozePresetDay;
  readonly amount: string;
  readonly unit: SnoozeDurationUnit;
  readonly time: string;
}

function draftFromOption(option: SnoozePresetSetting): Draft {
  const { amount, unit } = splitSnoozeMinutes(option.kind === "after" ? option.minutes : 60);
  return {
    when: option.kind === "after" ? "after" : option.day,
    amount: String(amount),
    unit,
    time: option.kind === "at" ? option.time : "09:00",
  };
}

const maxAmount = (unit: SnoozeDurationUnit) =>
  MAX_SNOOZE_PRESET_MINUTES / SNOOZE_UNIT_MINUTES[unit];

function optionFromDraft(draft: Draft): SnoozePresetSetting | null {
  if (draft.when !== "after") return { kind: "at", day: draft.when, time: draft.time };
  const amount = /^\d+$/.test(draft.amount.trim()) ? Number(draft.amount) : 0;
  return amount >= 1 && amount <= maxAmount(draft.unit)
    ? { kind: "after", minutes: amount * SNOOZE_UNIT_MINUTES[draft.unit] }
    : null;
}

export function SnoozeOptionSheet(props: {
  readonly option: SnoozePresetSetting;
  readonly isNew: boolean;
  readonly disabled: boolean;
  readonly onSave: (option: SnoozePresetSetting) => void;
  readonly onRemove: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const [draft, setDraft] = useState(() => draftFromOption(props.option));
  // Android's picker is a dialog that opens on mount; iOS shows its wheel in the sheet.
  const [timePickerOpen, setTimePickerOpen] = useState(Platform.OS === "ios");
  const option = optionFromDraft(draft);
  const time = formatTimeOfDay(draft.time);
  const update = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));

  return (
    <Sheet title={props.isNew ? gt("Add option") : gt("Edit option")} onClose={props.onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-4 px-5 pt-2 pb-8"
      >
        <ListSection title={gt("When")}>
          <View className="flex-row flex-wrap gap-2 p-4">
            {(["after", ...SnoozePresetDay.literals] as const).map((when) => (
              <Chip
                key={when}
                label={
                  when === "after"
                    ? gt("Duration")
                    : when === "today"
                      ? gt("Today")
                      : when === "tomorrow"
                        ? gt("Tomorrow")
                        : snoozeWeekdayName(when, locale)
                }
                selected={draft.when === when}
                onPress={() => update({ when })}
              />
            ))}
          </View>
        </ListSection>
        {draft.when === "after" ? (
          <ListSection
            title={gt("Duration")}
            {...(option === null
              ? {
                  footer: gt("Enter a whole number from 1 to {max}.", {
                    max: maxAmount(draft.unit),
                  }),
                }
              : {})}
          >
            <View className="gap-3 p-4">
              <TextInput
                accessibilityLabel={gt("Duration amount")}
                value={draft.amount}
                onChangeText={(amount) => update({ amount })}
                keyboardType="number-pad"
                selectTextOnFocus
                maxLength={5}
                className="rounded-lg bg-background px-3 py-2 text-foreground"
              />
              <SegmentedControl
                variant="card"
                options={[
                  { value: "minutes", label: gt("Minutes") },
                  { value: "hours", label: gt("Hours") },
                  { value: "days", label: gt("Days") },
                ]}
                selected={draft.unit}
                onSelect={(unit) => update({ unit })}
              />
            </View>
          </ListSection>
        ) : (
          <ListSection>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Time, {time}", { time })}
              accessibilityState={{ expanded: timePickerOpen }}
              onPress={() => setTimePickerOpen((open) => !open)}
              className="min-h-14 flex-row items-center gap-3 px-4 py-3 active:opacity-70"
            >
              <Text textRole="body" className="text-foreground">
                {gt("Time", { $context: "time of day" })}
              </Text>
              <Text textRole="footnote" className="min-w-0 flex-1 text-right text-foreground-muted">
                {time}
              </Text>
              <SymbolView
                name="chevron.right"
                size={14}
                tintColorClassName="accent-chevron"
                type="monochrome"
              />
            </Pressable>
            {timePickerOpen ? (
              <DateTimePicker
                value={timeOfDayDate(draft.time)}
                mode="time"
                display={Platform.OS === "ios" ? "spinner" : "default"}
                onDismiss={() => setTimePickerOpen(false)}
                onValueChange={(_, selected) => {
                  if (Platform.OS === "android") setTimePickerOpen(false);
                  update({ time: localSnoozeTime(selected) });
                }}
              />
            ) : null}
          </ListSection>
        )}
        <ListSection>
          <ListActionRow
            label={gt("Save")}
            disabled={props.disabled || option === null}
            onPress={() => {
              if (option) props.onSave(option);
            }}
          />
          {props.isNew ? null : (
            <View className="border-t border-border-subtle">
              <ListActionRow
                tone="danger"
                label={gt("Remove")}
                disabled={props.disabled}
                onPress={props.onRemove}
              />
            </View>
          )}
        </ListSection>
      </ScrollView>
    </Sheet>
  );
}
