import { describe, expect, it, vi } from "vite-plus/test";

import {
  calendarDayNumber,
  createMessageTimeFormatter,
  formatMessageTimestamp,
  messageDay,
} from "./messageTimestamp";

describe("formatMessageTimestamp", () => {
  const now = new Date(2026, 10, 8, 20, 0).getTime();
  const time = (date: Date) =>
    date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

  it("shows only the time for today, and the day and month for any earlier day", () => {
    const today = new Date(2026, 10, 8, 0, 5);
    const yesterday = new Date(2026, 10, 7, 23, 55);
    const lastYear = new Date(2025, 10, 5, 19, 17);
    expect(formatMessageTimestamp(today.toISOString(), now)).toBe(time(today));
    expect(formatMessageTimestamp(yesterday.toISOString(), now)).toBe(
      `${yesterday.toLocaleDateString(undefined, { month: "numeric", day: "numeric" })} ${time(yesterday)}`,
    );
    expect(formatMessageTimestamp(lastYear.toISOString(), now)).toBe(
      `${lastYear.toLocaleDateString(undefined, { month: "numeric", day: "numeric", year: "numeric" })} ${time(lastYear)}`,
    );
  });

  it("follows a system time zone change", () => {
    const previous = process.env.TZ;
    vi.useFakeTimers({ now: 0 });
    const sameDay = "2026-11-07T04:45:43.877Z";
    const earlierInWeek = "2026-11-04T20:00:00.000Z";
    const nowMs = Date.parse(sameDay);
    const timeIn = (iso: string, timeZone: string) =>
      new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", timeZone });
    const dayIn = (iso: string, timeZone: string) =>
      new Date(iso).toLocaleDateString(undefined, { month: "numeric", day: "numeric", timeZone });
    try {
      // Node re-resolves the default zone when TZ is assigned, like the OS zone changing.
      process.env.TZ = "America/New_York";
      const format24 = createMessageTimeFormatter(true);
      expect(formatMessageTimestamp(sameDay, nowMs)).toBe(timeIn(sameDay, "America/New_York"));
      expect(format24(sameDay, nowMs)).toBe("23:45");
      process.env.TZ = "Asia/Bangkok";
      vi.setSystemTime(Date.now() + 1_000);
      expect(formatMessageTimestamp(sameDay, nowMs)).toBe(timeIn(sameDay, "Asia/Bangkok"));
      expect(format24(sameDay, nowMs)).toBe("11:45");
      expect(formatMessageTimestamp(earlierInWeek, nowMs)).toBe(
        `${dayIn(earlierInWeek, "Asia/Bangkok")} ${timeIn(earlierInWeek, "Asia/Bangkok")}`,
      );
    } finally {
      vi.useRealTimers();
      if (previous === undefined) delete process.env.TZ;
      else process.env.TZ = previous;
    }
  });
});

describe("createMessageTimeFormatter", () => {
  const now = new Date(2026, 0, 1, 20, 0).getTime();

  it("follows the system clock preference over the locale's hour cycle", () => {
    const format24 = createMessageTimeFormatter(true, "en-US");
    expect(format24(new Date(2026, 0, 1, 15, 7).toISOString(), now)).toBe("15:07");
    expect(format24(new Date(2026, 0, 1, 0, 7).toISOString(), now)).toBe("00:07");
    const format12 = createMessageTimeFormatter(false, "en-GB");
    expect(format12(new Date(2026, 0, 1, 15, 7).toISOString(), now)).toMatch(/^3:07\spm$/i);
  });
});

describe("messageDay", () => {
  const at = (...parts: [number, number, number, number, number]) => new Date(...parts);
  const today = calendarDayNumber(at(2026, 0, 5, 0, 5).getTime());
  const label = (date: Date, options: Intl.DateTimeFormatOptions) => ({
    kind: "date",
    label: date.toLocaleDateString(undefined, options),
  });

  it("names today and yesterday by calendar day, not by elapsed hours", () => {
    expect(messageDay(at(2026, 0, 5, 0, 1).toISOString(), today)).toEqual({ kind: "today" });
    expect(messageDay(at(2026, 0, 4, 23, 59).toISOString(), today)).toEqual({ kind: "yesterday" });
    expect(messageDay(at(2026, 0, 6, 0, 1).toISOString(), today)).toEqual({ kind: "today" });
    expect(messageDay("not a date", today)).toBeNull();
  });

  it("uses the weekday within the last week, then a date, with its year when that differs", () => {
    const twoDays = at(2026, 0, 3, 12, 0);
    const sixDays = at(2025, 11, 30, 12, 0);
    const week = at(2025, 11, 29, 12, 0);
    const later = calendarDayNumber(at(2026, 5, 1, 12, 0).getTime());
    expect(messageDay(twoDays.toISOString(), today)).toEqual(label(twoDays, { weekday: "long" }));
    expect(messageDay(sixDays.toISOString(), today)).toEqual(label(sixDays, { weekday: "long" }));
    expect(messageDay(week.toISOString(), today)).toEqual(
      label(week, { month: "numeric", day: "numeric", year: "numeric" }),
    );
    expect(messageDay(twoDays.toISOString(), later)).toEqual(
      label(twoDays, { month: "numeric", day: "numeric" }),
    );
  });

  it("counts days in the system's current time zone", () => {
    const previous = process.env.TZ;
    vi.useFakeTimers({ now: 0 });
    const late = "2026-11-07T04:45:00.000Z";
    try {
      process.env.TZ = "America/New_York";
      vi.setSystemTime(10_000);
      expect(calendarDayNumber(Date.parse(late))).toBe(Date.UTC(2026, 10, 6) / 86_400_000);
      process.env.TZ = "Asia/Bangkok";
      vi.setSystemTime(20_000);
      expect(calendarDayNumber(Date.parse(late))).toBe(Date.UTC(2026, 10, 7) / 86_400_000);
    } finally {
      vi.useRealTimers();
      if (previous === undefined) delete process.env.TZ;
      else process.env.TZ = previous;
    }
  });
});
