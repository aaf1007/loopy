import type { StudioAutomation, StudioSchedule } from "@t3tools/contracts";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { msg } from "gt-react";
import { getActiveLocale, m, type MessageResolver } from "../../i18n/messages";
import { scheduleLabel } from "../settings/scheduledTasksSettings.logic";

export const defaultStudioAutomation = {
  schedule: { type: "schedule", schedule: { type: "daily", time: "09:00" } },
  issues: { type: "issues" },
  pullRequests: { type: "pullRequests" },
  webhook: { type: "webhook" },
} satisfies { [K in StudioAutomation["type"]]: Extract<StudioAutomation, { type: K }> };

function studioScheduleLabel(
  schedule: StudioSchedule,
  timestampFormat: TimestampFormat,
  timeZone?: string,
  resolve: MessageResolver = m,
  locale: string = getActiveLocale(),
) {
  return scheduleLabel(
    schedule.type === "interval"
      ? { type: "interval", everyMs: schedule.minutes * 60_000 }
      : {
          type: "fixed_time",
          timeOfDay: schedule.time,
          ...(schedule.weekdays ? { weekdays: schedule.weekdays } : {}),
        },
    timestampFormat,
    timeZone,
    null,
    resolve,
    locale,
  );
}

export function studioAutomationLabel(
  automation: StudioAutomation,
  timestampFormat: TimestampFormat,
  timeZone?: string,
  resolve: MessageResolver = m,
  locale: string = getActiveLocale(),
) {
  switch (automation.type) {
    case "schedule":
      return studioScheduleLabel(automation.schedule, timestampFormat, timeZone, resolve, locale);
    case "issues": {
      const labels = automation.labels?.join(", ");
      return labels
        ? resolve(msg("New issue labeled {labels}", { labels }))
        : automation.query
          ? resolve(msg("New issue matching {query}", { query: automation.query }))
          : resolve(msg("New issue"));
    }
    case "pullRequests":
      return automation.query
        ? resolve(msg("New pull request matching {query}", { query: automation.query }))
        : resolve(msg("New pull request"));
    case "webhook":
      return resolve(msg("On webhook"));
  }
}

export function parseStudioLabels(text: string) {
  const labels = [
    ...new Set(
      text
        .split(",")
        .map((label) => label.trim().slice(0, 100))
        .filter(Boolean),
    ),
  ];
  return labels.slice(0, 20);
}
