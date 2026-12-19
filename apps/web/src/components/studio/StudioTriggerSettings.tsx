import type { StudioAutomation, StudioSchedule, StudioSettings } from "@t3tools/contracts";
import { useGT, useLocale } from "gt-react";
import { Input } from "../ui/input";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "../ui/number-field";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { weekdayShortLabel } from "../settings/scheduledTasksSettings.logic";
import { Choice } from "./StudioChoice";
import { defaultStudioAutomation, parseStudioLabels } from "./studioAutomation.logic";

type Trigger = Extract<StudioSettings, { kind: "trigger" }>;
type Mode = "off" | StudioAutomation["type"];

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0] as const;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function StudioTriggerSettings({
  trigger,
  readOnly,
  configure,
  startTyping,
}: {
  trigger: Trigger;
  readOnly: boolean;
  configure: (next: Trigger, typing?: boolean) => void;
  startTyping: () => void;
}) {
  const gt = useGT();
  const { automation } = trigger;
  const label = gt("Also start automatically");
  function change(next: StudioAutomation | undefined, typing = false) {
    const { automation: _previous, ...rest } = trigger;
    configure(next ? { ...rest, automation: next } : rest, typing);
  }
  function changeSchedule(schedule: StudioSchedule, typing = false) {
    change({ type: "schedule", schedule }, typing);
  }
  return (
    <>
      <Choice<Mode>
        label={label}
        value={automation?.type ?? "off"}
        disabled={readOnly}
        options={{
          off: gt("Off"),
          schedule: gt("On a schedule"),
          issues: gt("New GitHub issue"),
          pullRequests: gt("New pull request"),
          webhook: gt("Webhook request"),
        }}
        change={(mode) => change(mode === "off" ? undefined : defaultStudioAutomation[mode])}
      />
      {automation?.type === "schedule" && (
        <div className="grid gap-3 rounded-lg border bg-muted/30 p-3">
          <Choice<StudioSchedule["type"]>
            label={gt("Repeat")}
            value={automation.schedule.type}
            disabled={readOnly}
            options={{ daily: gt("At a time of day"), interval: gt("Every few minutes") }}
            change={(type) =>
              changeSchedule(
                type === "interval"
                  ? { type, minutes: 60 }
                  : defaultStudioAutomation.schedule.schedule,
              )
            }
          />
          {automation.schedule.type === "interval" ? (
            <NumberField
              min={1}
              max={7 * 24 * 60}
              step={1}
              disabled={readOnly}
              value={automation.schedule.minutes}
              onValueChange={(minutes) => {
                if (minutes !== null && Number.isInteger(minutes) && minutes >= 1)
                  changeSchedule(
                    { type: "interval", minutes: Math.min(minutes, 7 * 24 * 60) },
                    true,
                  );
              }}
            >
              <span className="text-xs text-muted-foreground">{gt("Minutes between runs")}</span>
              <NumberFieldGroup>
                <NumberFieldDecrement aria-label={gt("Fewer minutes")} />
                <NumberFieldInput aria-label={gt("Minutes between runs")} onFocus={startTyping} />
                <NumberFieldIncrement aria-label={gt("More minutes")} />
              </NumberFieldGroup>
            </NumberField>
          ) : (
            <DailySchedule
              schedule={automation.schedule}
              readOnly={readOnly}
              change={changeSchedule}
              startTyping={startTyping}
            />
          )}
          <span className="text-xs text-muted-foreground">
            {gt("Times use this environment’s time zone. Missed runs are skipped.")}
          </span>
        </div>
      )}
      {automation?.type === "issues" && (
        <div className="grid gap-3 rounded-lg border bg-muted/30 p-3">
          <label className="grid gap-1.5 text-xs text-muted-foreground">
            {gt("Labels")}
            <Input
              key={(automation.labels ?? []).join(",")}
              aria-label={gt("Labels")}
              placeholder={gt("bug, triage")}
              defaultValue={(automation.labels ?? []).join(", ")}
              readOnly={readOnly}
              onBlur={(event) => {
                const { labels: _previous, ...rest } = automation;
                const labels = parseStudioLabels(event.target.value);
                change(labels.length ? { ...rest, labels } : rest);
              }}
            />
            <span>{gt("Separate labels with commas. Issues need every label.")}</span>
          </label>
          <SearchFilter
            automation={automation}
            readOnly={readOnly}
            change={change}
            startTyping={startTyping}
          />
        </div>
      )}
      {automation?.type === "pullRequests" && (
        <div className="grid gap-3 rounded-lg border bg-muted/30 p-3">
          <SearchFilter
            automation={automation}
            readOnly={readOnly}
            change={change}
            startTyping={startTyping}
          />
        </div>
      )}
      {automation?.type === "webhook" && (
        <p className="text-xs text-muted-foreground">
          {gt(
            "Activating gives this workflow a private URL. Each request starts one run with its body as data.",
          )}
        </p>
      )}
      {automation && (
        <p className="text-xs text-muted-foreground">
          {automation.type === "issues" || automation.type === "pullRequests"
            ? gt(
                "Checks the project’s repository about once a minute. Only items opened after activation start a run. Saving never starts it; activate it in Automations.",
              )
            : gt("Saving never starts it; activate it in Automations.")}
        </p>
      )}
    </>
  );
}

function DailySchedule({
  schedule,
  readOnly,
  change,
  startTyping,
}: {
  schedule: Extract<StudioSchedule, { type: "daily" }>;
  readOnly: boolean;
  change: (schedule: StudioSchedule, typing?: boolean) => void;
  startTyping: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const narrow = new Intl.DateTimeFormat(locale, { weekday: "narrow", timeZone: "UTC" });
  const days = schedule.weekdays ?? WEEKDAYS;
  return (
    <>
      <label className="grid gap-1.5 text-xs text-muted-foreground">
        {gt("Run at")}
        <Input
          type="time"
          nativeInput
          aria-label={gt("Run at")}
          value={schedule.time}
          readOnly={readOnly}
          onFocus={startTyping}
          onChange={(event) => {
            if (TIME.test(event.target.value))
              change({ ...schedule, time: event.target.value }, true);
          }}
        />
      </label>
      <ToggleGroup
        multiple
        variant="outline"
        size="sm"
        disabled={readOnly}
        aria-label={gt("Days to run")}
        value={days.map(String)}
        onValueChange={(values) => {
          if (values.length === 0) return;
          const { weekdays: _previous, ...rest } = schedule;
          change(
            values.length === WEEKDAYS.length
              ? rest
              : { ...rest, weekdays: WEEKDAYS.filter((day) => values.includes(String(day))) },
          );
        }}
      >
        {WEEKDAYS.map((day) => (
          <Toggle key={day} value={String(day)} aria-label={weekdayShortLabel(day, locale)}>
            {/* 2024-01-07 was a Sunday. */}
            {narrow.format(Date.UTC(2024, 0, 7 + day))}
          </Toggle>
        ))}
      </ToggleGroup>
    </>
  );
}

function SearchFilter({
  automation,
  readOnly,
  change,
  startTyping,
}: {
  automation: Extract<StudioAutomation, { type: "issues" | "pullRequests" }>;
  readOnly: boolean;
  change: (next: StudioAutomation, typing?: boolean) => void;
  startTyping: () => void;
}) {
  const gt = useGT();
  const label = gt("Search filter");
  return (
    <label className="grid gap-1.5 text-xs text-muted-foreground">
      {label}
      <Input
        aria-label={label}
        value={automation.query ?? ""}
        maxLength={500}
        readOnly={readOnly}
        placeholder={gt("Optional")}
        onFocus={startTyping}
        onChange={(event) => {
          const { query: _previous, ...rest } = automation;
          const query = event.target.value;
          change(query ? { ...rest, query } : rest, true);
        }}
      />
    </label>
  );
}
