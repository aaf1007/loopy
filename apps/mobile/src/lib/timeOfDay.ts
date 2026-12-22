/** A stored `HH:MM` as a time picker's value: today at that time, or 09:00 when it is malformed. */
export function timeOfDayDate(value: string): Date {
  const [hours, minutes] = value.split(":").map(Number);
  const time = new Date();
  time.setHours(
    Number.isInteger(hours) ? (hours ?? 9) : 9,
    Number.isInteger(minutes) ? (minutes ?? 0) : 0,
    0,
    0,
  );
  return time;
}

export function formatTimeOfDay(value: string): string {
  const [hours, minutes] = value.split(":").map(Number);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return value;
  return timeOfDayDate(value).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}
