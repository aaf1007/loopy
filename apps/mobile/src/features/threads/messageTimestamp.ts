// Formatters pin the default zone when built, and Hermes keeps Date's local offset until a cold
// start (react/react-native#59131), so formatting and day checks follow the zone Intl reports.
function buildFormatters(timeZone: string) {
  return {
    timeZone,
    time: new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", timeZone }),
    date: new Intl.DateTimeFormat(undefined, { month: "numeric", day: "numeric", timeZone }),
    dateWithYear: new Intl.DateTimeFormat(undefined, {
      month: "numeric",
      day: "numeric",
      year: "numeric",
      timeZone,
    }),
    year: new Intl.DateTimeFormat(undefined, { year: "numeric", timeZone }),
    weekday: new Intl.DateTimeFormat(undefined, { weekday: "long", timeZone }),
    // Fixed locale, so the parts can be read back as numbers.
    calendarDay: new Intl.DateTimeFormat("en-US", {
      year: "numeric",
      month: "numeric",
      day: "numeric",
      timeZone,
    }),
  };
}

// Reading the zone builds a formatter (tens of µs), so feed rows share one read per second.
const ZONE_RECHECK_MS = 1_000;
let formatters: ReturnType<typeof buildFormatters> | null = null;
let zoneCheckedAt = 0;
function currentFormatters() {
  const now = Date.now();
  if (formatters && Math.abs(now - zoneCheckedAt) < ZONE_RECHECK_MS) return formatters;
  zoneCheckedAt = now;
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!formatters || formatters.timeZone !== timeZone) formatters = buildFormatters(timeZone);
  return formatters;
}

/** Time only for today's messages; older ones lead with the day and month. */
export function formatMessageTimestamp(
  input: string,
  nowMs: number = Date.now(),
  timeFormatter?: Intl.DateTimeFormat,
): string {
  const timestamp = Date.parse(input);
  if (Number.isNaN(timestamp)) return "";
  const f = currentFormatters();
  const time = (timeFormatter ?? f.time).format(timestamp);
  const dateWithYear = f.dateWithYear.format(timestamp);
  if (dateWithYear === f.dateWithYear.format(nowMs)) return time;
  const sameYear = f.year.format(timestamp) === f.year.format(nowMs);
  return `${sameYear ? f.date.format(timestamp) : dateWithYear} ${time}`;
}

/** The calendar day in the current zone, counted so that neighboring days differ by one. */
export function calendarDayNumber(ms: number = Date.now()): number {
  const [month, day, year] = currentFormatters().calendarDay.format(ms).split("/").map(Number);
  return Date.UTC(year!, month! - 1, day!) / 86_400_000;
}

export type MessageDay =
  | { readonly kind: "today" }
  | { readonly kind: "yesterday" }
  | { readonly kind: "date"; readonly label: string };

/** How a time line names the day of a message: by weekday within the last week, then by date. */
export function messageDay(input: string, today: number): MessageDay | null {
  const timestamp = Date.parse(input);
  if (Number.isNaN(timestamp)) return null;
  const day = calendarDayNumber(timestamp);
  const daysAgo = today - day;
  // A server clock slightly ahead can put a new message on tomorrow's date.
  if (daysAgo <= 0) return { kind: "today" };
  if (daysAgo === 1) return { kind: "yesterday" };
  const f = currentFormatters();
  if (daysAgo < 7) return { kind: "date", label: f.weekday.format(timestamp) };
  const yearOf = (dayNumber: number) => new Date(dayNumber * 86_400_000).getUTCFullYear();
  const sameYear = yearOf(day) === yearOf(today);
  return { kind: "date", label: (sameYear ? f.date : f.dateWithYear).format(timestamp) };
}

/** `is24Hour` overrides the locale's hour cycle with the system clock preference when known. */
export function createMessageTimeFormatter(is24Hour: boolean | undefined, locale?: string) {
  let cached: { timeZone: string; formatter: Intl.DateTimeFormat } | null = null;
  return (input: string, nowMs?: number): string => {
    const { timeZone } = currentFormatters();
    if (cached?.timeZone !== timeZone) {
      cached = {
        timeZone,
        formatter: new Intl.DateTimeFormat(locale, {
          hour: "numeric",
          minute: "2-digit",
          timeZone,
          ...(is24Hour === undefined ? {} : { hourCycle: is24Hour ? "h23" : "h12" }),
        }),
      };
    }
    return formatMessageTimestamp(input, nowMs, cached.formatter);
  };
}
