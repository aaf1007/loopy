import { useState } from "react";
import {
  DEFAULT_SNOOZE_PRESETS,
  MAX_SNOOZE_PRESET_MINUTES,
  MAX_SNOOZE_PRESETS,
  SnoozePresetDay,
  type SnoozePresetSetting,
} from "@t3tools/contracts/settings";
import {
  nextSnoozeOption,
  previewSnoozeOptions,
  sameSnoozeOptions,
  snoozeWeekdayName,
  SNOOZE_UNIT_MINUTES,
  sortSnoozeRows,
  splitSnoozeMinutes,
  type SnoozeDurationUnit,
} from "@t3tools/client-runtime/state/snooze-options";
import { resolveSnoozePresets } from "@t3tools/client-runtime/state/thread-settled";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import { msg, T, useGT, useLocale, useMessages, Var } from "gt-react";
import { PlusIcon, XIcon } from "lucide-react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { reconcileSnoozeDraft } from "./SnoozePresetsSettings.logic";
import { formatShortTimestamp } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "../ui/number-field";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";

const UNIT_LABELS: Record<SnoozeDurationUnit, string> = {
  minutes: msg("{count, plural, one {minute} other {minutes}}"),
  hours: msg("{count, plural, one {hour} other {hours}}"),
  days: msg("{count, plural, one {day} other {days}}"),
};

const WHEN_LABELS: Record<"after" | "today" | "tomorrow", string> = {
  after: msg("In", { $context: "snooze for a duration, as in: In 2 hours" }),
  today: msg("Today"),
  tomorrow: msg("Tomorrow"),
};

function whenLabel(
  value: "after" | SnoozePresetDay,
  resolve: (message: string) => string,
  locale: string,
): string {
  if (value === "after" || value === "today" || value === "tomorrow") {
    return resolve(WHEN_LABELS[value]);
  }
  return snoozeWeekdayName(value, locale);
}
const WHEN_VALUES = ["after", ...SnoozePresetDay.literals] as const;

const isSnoozePresetDay = Schema.is(SnoozePresetDay);

interface KindMemory {
  readonly minutes: number;
  readonly time: string;
}

function withWhen(
  preset: SnoozePresetSetting,
  when: string,
  memory: KindMemory,
): SnoozePresetSetting | null {
  if (when === "after") {
    return preset.kind === "after" ? preset : { kind: "after", minutes: memory.minutes };
  }
  if (!isSnoozePresetDay(when)) return null;
  return { kind: "at", day: when, time: preset.kind === "at" ? preset.time : memory.time };
}

/**
 * Edits the snooze menu's options. Rows sort by wake time like the menu, but only when focus
 * leaves the list, so a row never moves under the pointer mid-edit.
 */
export function SnoozePresetsRow() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const saved = settings.snoozePresets;
  const nowMinute = useNowMinute();
  const now = new Date(`${nowMinute}Z`);
  // Edits build on a local draft, so a second edit before the first save echoes back
  // does not restore what the first one changed. Echoes of our own writes keep the draft.
  // Row keys survive removals and sorts, so a row's in-progress field state stays with it.
  // One state, so a sort queued in the same event as an edit applies on top of it.
  const [rows, setRows] = useState(() =>
    sortSnoozeRows(
      saved,
      saved.map((_, index) => index),
      now,
    ),
  );
  const { presets, keys } = rows;
  const [nextKey, setNextKey] = useState(saved.length);
  // Null forces the next render to adopt the saved value, as after a failed write.
  const [savedSource, setSavedSource] = useState<ReadonlyArray<SnoozePresetSetting> | null>(saved);
  // Environments disagree, so equal-looking edits and Reset must still write to all of them.
  const mixed = useScopedSettingsMixed(["snoozePresets"]);
  const [written, setWritten] = useState<ReadonlyArray<ReadonlyArray<SnoozePresetSetting>>>([]);
  const freshKeys = (count: number) => {
    setNextKey(nextKey + count);
    return Array.from({ length: count }, (_, index) => nextKey + index);
  };
  if (!Equal.equals(savedSource, saved)) {
    setSavedSource(saved);
    const reconciled = reconcileSnoozeDraft(written, saved);
    if (reconciled.adopt) {
      setWritten([]);
      setRows(sortSnoozeRows(saved, freshKeys(saved.length), now));
    } else {
      setWritten(reconciled.pending);
    }
  }
  const save = (
    snoozePresets: ReadonlyArray<SnoozePresetSetting>,
    nextKeys: ReadonlyArray<number> = keys,
  ) => {
    if (!mixed && Equal.equals(snoozePresets, presets)) return;
    setRows({ presets: snoozePresets, keys: nextKeys });
    setWritten((previous) => [...previous, snoozePresets]);
    updateSettings(
      { snoozePresets },
      {
        onFailed: () => {
          setWritten([]);
          setSavedSource(null);
        },
      },
    );
  };
  const replaceAt = (index: number, next: SnoozePresetSetting) =>
    save(presets.map((preset, candidate) => (candidate === index ? next : preset)));

  return (
    <SettingsRow
      serverScoped
      settingKeys={["snoozePresets"]}
      {...searchableSetting("snooze-options")}
      description={gt(
        "Choices in every snooze menu, listed soonest first. Weekdays mean the next one after today.",
      )}
      resetAction={
        !mixed && sameSnoozeOptions(presets, DEFAULT_SNOOZE_PRESETS) ? null : (
          <SettingResetButton
            ariaLabel={gt("Reset snooze options to default")}
            onClick={() => {
              const sorted = sortSnoozeRows(
                DEFAULT_SNOOZE_PRESETS,
                freshKeys(DEFAULT_SNOOZE_PRESETS.length),
                now,
              );
              save(sorted.presets, sorted.keys);
            }}
          />
        )
      }
    >
      <SnoozePresetList
        presets={presets}
        keys={keys}
        timestampFormat={settings.timestampFormat}
        onChange={replaceAt}
        onRemove={(index) =>
          save(
            presets.filter((_, candidate) => candidate !== index),
            keys.filter((_, candidate) => candidate !== index),
          )
        }
        onAdd={() => save([...presets, nextSnoozeOption(presets)], [...keys, ...freshKeys(1)])}
        onSettle={() => setRows((current) => sortSnoozeRows(current.presets, current.keys, now))}
      />
    </SettingsRow>
  );
}

function SnoozePresetList(props: {
  presets: ReadonlyArray<SnoozePresetSetting>;
  keys: ReadonlyArray<number>;
  timestampFormat: Parameters<typeof formatShortTimestamp>[1];
  onChange: (index: number, preset: SnoozePresetSetting) => void;
  onRemove: (index: number) => void;
  onAdd: () => void;
  onSettle: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const nowMinute = useNowMinute();
  const now = new Date(`${nowMinute}Z`);
  const formatTime = (date: Date) =>
    formatShortTimestamp(date.toISOString(), props.timestampFormat, locale);
  const previews = previewSnoozeOptions(props.presets, now, { formatTime, locale }, m);
  const unlistedText = {
    passed: gt("Passed for today"),
    duplicate: gt("Duplicate of an option above"),
    "same-time": gt("Same time as an option above"),
  };

  const menuPresets = resolveSnoozePresets(now, { presets: props.presets, formatTime, locale }, m);
  const repeatedLabels = new Set(
    menuPresets
      .map((preset) => preset.label)
      .filter((label, index, labels) => labels.indexOf(label) !== index),
  );
  const menuOrder = menuPresets.map((preset) =>
    repeatedLabels.has(preset.label) ? `${preset.label} ${preset.whenLabel}` : preset.label,
  );

  return (
    <div
      className="flex flex-col gap-1.5 pt-3 pb-2"
      onBlur={(event) => {
        const list = event.currentTarget;
        const next = event.relatedTarget;
        if (list.contains(next)) return;
        // Select popups portal out of the list, so focus moving into one is not leaving it.
        if (next instanceof Element && next.closest('[data-slot="select-popup"]')) return;
        // Waits for the amount field's blur commit, and skips its Enter blur-and-refocus.
        queueMicrotask(() => {
          if (!list.contains(document.activeElement)) props.onSettle();
        });
      }}
    >
      {props.presets.map((preset, index) => {
        const preview = previews[index]!;
        return (
          <div
            key={props.keys[index]}
            role="group"
            aria-label={gt("Snooze option {number}", { number: index + 1 })}
            className="flex flex-wrap items-center gap-2"
          >
            <SnoozePresetFields preset={preset} onChange={(next) => props.onChange(index, next)} />
            <div className="ml-auto flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
              {preview.status === "listed" ? (
                <span className="truncate">
                  <span className="text-foreground">{preview.preset.label}</span>
                  <span className="ps-2 tabular-nums">{preview.preset.whenLabel}</span>
                </span>
              ) : (
                <span className="truncate">{unlistedText[preview.status]}</span>
              )}
              <Button
                variant="ghost-muted"
                size="icon-sm"
                aria-label={gt("Remove snooze option {number}", { number: index + 1 })}
                onClick={() => props.onRemove(index)}
              >
                <XIcon />
              </Button>
            </div>
          </div>
        );
      })}
      <p className="text-xs text-muted-foreground">
        {menuOrder.length === 0
          ? gt("Menus offer only Custom…")
          : gt("Menu now: {options}", { options: menuOrder.join(" · ") })}
      </p>
      <div>
        <Button
          variant="ghost-muted"
          size="compact"
          // Not `disabled`: that drops focus, which the list would read as leaving it and sort.
          aria-disabled={props.presets.length >= MAX_SNOOZE_PRESETS || undefined}
          onClick={props.presets.length >= MAX_SNOOZE_PRESETS ? undefined : props.onAdd}
        >
          <PlusIcon />
          <T>Add option</T>
        </Button>
        {props.presets.length >= MAX_SNOOZE_PRESETS ? (
          <span className="ps-2 text-xs text-muted-foreground">
            <T>
              Up to <Var>{MAX_SNOOZE_PRESETS}</Var> options
            </T>
          </span>
        ) : null}
      </div>
    </div>
  );
}

function SnoozePresetFields(props: {
  preset: SnoozePresetSetting;
  onChange: (preset: SnoozePresetSetting) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const { preset, onChange } = props;
  const when = preset.kind === "after" ? "after" : preset.day;
  // Switching between a duration and a set time keeps the other kind's last value, so a
  // misclick on "When" can be undone without retyping it.
  const [memory, setMemory] = useState<KindMemory>({ minutes: 60, time: "09:00" });
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <Select
        value={when}
        items={Object.fromEntries(WHEN_VALUES.map((value) => [value, whenLabel(value, m, locale)]))}
        onValueChange={(value) => {
          const next = value === null ? null : withWhen(preset, value, memory);
          if (!next) return;
          if (next.kind !== preset.kind) {
            setMemory(
              preset.kind === "after"
                ? { ...memory, minutes: preset.minutes }
                : { ...memory, time: preset.time },
            );
          }
          onChange(next);
        }}
      >
        <SelectTrigger size="sm" className="w-32" aria-label={gt("When")}>
          <SelectValue />
        </SelectTrigger>
        <SelectPopup>
          {WHEN_VALUES.map((value) => (
            <SelectItem hideIndicator key={value} value={value}>
              {whenLabel(value, m, locale)}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
      {preset.kind === "after" ? (
        <DurationFields
          minutes={preset.minutes}
          onChange={(minutes) => onChange({ ...preset, minutes })}
        />
      ) : (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">
            {gt("at", { $context: "before a time of day, as in: Monday at 09:00" })}
          </span>
          <Input
            nativeInput
            size="sm"
            type="time"
            className="w-32"
            aria-label={gt("Time", { $context: "time of day" })}
            value={preset.time}
            onChange={(event) => {
              if (/^\d{2}:\d{2}$/.test(event.target.value)) {
                onChange({ ...preset, time: event.target.value });
              }
            }}
          />
        </div>
      )}
    </div>
  );
}

function DurationFields(props: { minutes: number; onChange: (minutes: number) => void }) {
  const gt = useGT();
  const m = useMessages();
  // The chosen unit stays put while stepping, so 59 → 60 minutes does not jump to hours.
  const [chosenUnit, setChosenUnit] = useState(() => splitSnoozeMinutes(props.minutes).unit);
  const unit =
    props.minutes % SNOOZE_UNIT_MINUTES[chosenUnit] === 0
      ? chosenUnit
      : splitSnoozeMinutes(props.minutes).unit;
  const amount = props.minutes / SNOOZE_UNIT_MINUTES[unit];
  const maxAmount = Math.floor(MAX_SNOOZE_PRESET_MINUTES / SNOOZE_UNIT_MINUTES[unit]);
  // Typing stays local until the field commits (blur, Enter, or a step), so half-typed
  // values never reach the server.
  const [draft, setDraft] = useState<number | null>(amount);
  const [draftSource, setDraftSource] = useState(`${props.minutes}:${unit}`);
  if (draftSource !== `${props.minutes}:${unit}`) {
    setDraftSource(`${props.minutes}:${unit}`);
    setDraft(amount);
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <NumberField
        size="sm"
        className="w-32"
        min={1}
        max={maxAmount}
        step={1}
        value={draft}
        onValueChange={setDraft}
        onValueCommitted={(value) => {
          if (value === null) {
            setDraft(amount);
            return;
          }
          const next = Math.min(maxAmount, Math.max(1, Math.round(value)));
          setDraft(next);
          if (next !== amount) props.onChange(next * SNOOZE_UNIT_MINUTES[unit]);
        }}
      >
        <NumberFieldGroup>
          <NumberFieldDecrement aria-label={gt("Decrease")} />
          <NumberFieldInput
            aria-label={gt("Amount")}
            // Base UI commits on blur but not on Enter; refocus so keyboard users stay put.
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              const input = event.currentTarget;
              input.blur();
              input.focus();
            }}
          />
          <NumberFieldIncrement aria-label={gt("Increase")} />
        </NumberFieldGroup>
      </NumberField>
      <Select
        value={unit}
        items={Object.fromEntries(
          (Object.keys(UNIT_LABELS) as SnoozeDurationUnit[]).map((value) => [
            value,
            m(UNIT_LABELS[value], { count: amount }),
          ]),
        )}
        onValueChange={(value) => {
          if (value === "minutes" || value === "hours" || value === "days") {
            setChosenUnit(value);
            props.onChange(
              Math.min(amount * SNOOZE_UNIT_MINUTES[value], MAX_SNOOZE_PRESET_MINUTES),
            );
          }
        }}
      >
        <SelectTrigger
          size="sm"
          className="w-28"
          aria-label={gt("Unit", { $context: "unit of time" })}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectPopup>
          {(Object.keys(UNIT_LABELS) as SnoozeDurationUnit[]).map((value) => (
            <SelectItem hideIndicator key={value} value={value}>
              {m(UNIT_LABELS[value], { count: amount })}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
}
