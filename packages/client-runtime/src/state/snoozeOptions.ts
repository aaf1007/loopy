import {
  DEFAULT_SNOOZE_PRESETS,
  type SnoozePresetDay,
  type SnoozePresetSetting,
} from "@t3tools/contracts/settings";
import * as Equal from "effect/Equal";
import type { MFunctionType } from "gt-i18n/types";

import {
  resolveSnoozePreset,
  snoozePresetId,
  type SnoozePreset,
  type SnoozePresetOptions,
} from "./threadSettled.ts";

export const SNOOZE_UNIT_MINUTES = { minutes: 1, hours: 60, days: 24 * 60 } as const;
export type SnoozeDurationUnit = keyof typeof SNOOZE_UNIT_MINUTES;

/** The largest unit that divides the duration evenly. */
export function splitSnoozeMinutes(minutes: number): { amount: number; unit: SnoozeDurationUnit } {
  const unit =
    minutes % SNOOZE_UNIT_MINUTES.days === 0
      ? "days"
      : minutes % SNOOZE_UNIT_MINUTES.hours === 0
        ? "hours"
        : "minutes";
  return { amount: minutes / SNOOZE_UNIT_MINUTES[unit], unit };
}

// 2024-01-01 was a Monday.
const WEEKDAY_DATES: Record<Exclude<SnoozePresetDay, "today" | "tomorrow">, number> = {
  monday: Date.UTC(2024, 0, 1),
  tuesday: Date.UTC(2024, 0, 2),
  wednesday: Date.UTC(2024, 0, 3),
  thursday: Date.UTC(2024, 0, 4),
  friday: Date.UTC(2024, 0, 5),
  saturday: Date.UTC(2024, 0, 6),
  sunday: Date.UTC(2024, 0, 7),
};

export function snoozeWeekdayName(day: keyof typeof WEEKDAY_DATES, locale: string): string {
  const name = new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" }).format(
    WEEKDAY_DATES[day],
  );
  return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
}

// Offered in order when adding, skipping any already in the list.
const ADD_CANDIDATES: ReadonlyArray<SnoozePresetSetting> = [
  ...DEFAULT_SNOOZE_PRESETS,
  { kind: "after", minutes: 30 },
  { kind: "at", day: "saturday", time: "09:00" },
  { kind: "after", minutes: 24 * 60 },
];

export function nextSnoozeOption(presets: ReadonlyArray<SnoozePresetSetting>): SnoozePresetSetting {
  const used = new Set(presets.map(snoozePresetId));
  return (
    ADD_CANDIDATES.find((candidate) => !used.has(snoozePresetId(candidate))) ?? {
      kind: "after",
      minutes: 60,
    }
  );
}

/** Row order is only display order, so it does not make a list differ from the defaults. */
export function sameSnoozeOptions(
  left: ReadonlyArray<SnoozePresetSetting>,
  right: ReadonlyArray<SnoozePresetSetting>,
): boolean {
  return Equal.equals(left.map(snoozePresetId).sort(), right.map(snoozePresetId).sort());
}

/**
 * Orders editor rows the way the menu lists them: soonest wake first, with options that
 * have no wake right now (a passed "Today") last. Ties keep their current order.
 */
export function sortSnoozeRows<K>(
  presets: ReadonlyArray<SnoozePresetSetting>,
  keys: ReadonlyArray<K>,
  now: Date,
): { readonly presets: ReadonlyArray<SnoozePresetSetting>; readonly keys: ReadonlyArray<K> } {
  const order = presets
    .map((preset, index) => ({
      index,
      wake: resolveSnoozePreset(preset, now)?.snoozedUntil ?? null,
    }))
    // `map` returned a new array; Hermes has no `toSorted`.
    .sort((a, b) =>
      a.wake === b.wake ? 0 : a.wake === null ? 1 : b.wake === null ? -1 : a.wake < b.wake ? -1 : 1,
    );
  return {
    presets: order.map(({ index }) => presets[index]!),
    keys: order.map(({ index }) => keys[index]!),
  };
}

/** What each editor row does in the menu now: its entry there, or why it has none. */
export type SnoozeOptionPreview =
  | { readonly status: "listed"; readonly preset: SnoozePreset }
  | { readonly status: "passed" | "duplicate" | "same-time" };

export function previewSnoozeOptions(
  presets: ReadonlyArray<SnoozePresetSetting>,
  now: Date,
  display: Pick<SnoozePresetOptions, "formatTime" | "locale">,
  resolve: MFunctionType,
): ReadonlyArray<SnoozeOptionPreview> {
  const seenIds = new Set<string>();
  const seenWakes = new Set<string>();
  return presets.map((setting) => {
    const preset = resolveSnoozePreset(setting, now, display.formatTime, resolve, display.locale);
    if (preset === null) return { status: "passed" };
    if (seenIds.has(preset.id)) return { status: "duplicate" };
    if (seenWakes.has(preset.snoozedUntil)) return { status: "same-time" };
    seenIds.add(preset.id);
    seenWakes.add(preset.snoozedUntil);
    return { status: "listed", preset };
  });
}
