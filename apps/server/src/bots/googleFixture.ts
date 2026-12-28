import type { GoogleAppIssue, GoogleAppReader } from "@t3tools/provider-core/server/driver";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

export const maya = { id: "101", email: "Maya@example.invalid" };
export const omar = { id: "202", email: "omar@example.invalid" };
// The day US clocks move forward, so the local day is 23 hours long.
export const now = "2026-03-08T15:00:00.000Z";
export const clock = TestClock.setTime(Date.parse(now));
export const mail = (id: string, thread: string, at: string, extra = {}) => ({
  id,
  thread_id: thread,
  from_: "sam@example.invalid",
  subject: "Proposal",
  snippet: "Can&#39;t open it",
  labels: ["INBOX", "UNREAD"],
  email_ts: at,
  ...extra,
});
export const event = (id: string, start: string, end: string, extra = {}) => ({
  id,
  summary: id,
  start,
  end,
  transparency: "opaque",
  ...extra,
});
type Call = [string, Record<string, unknown>];

/** A fictional Codex with Google connected. Page tokens are indexes into each list. */
export function googleHost() {
  const calls: Call[] = [];
  const host = {
    calls,
    opened: 0,
    profile: maya as typeof maya | { id: null; email: string },
    calendarIssue: null as GoogleAppIssue | null,
    mail: [{ emails: [mail("m1", "t1", now)] }] as unknown[],
    events: [{ events: [] }] as unknown[],
    onProfile: Effect.void as Effect.Effect<void>,
    onSearch: Effect.void as Effect.Effect<void>,
    open: Effect.sync((): GoogleAppReader => {
      host.opened++;
      return (tool, input) =>
        Effect.gen(function* () {
          calls.push([tool, input]);
          if (tool.startsWith("google_calendar") && host.calendarIssue)
            return yield* Effect.fail(host.calendarIssue);
          if (tool.endsWith("get_profile")) {
            yield* host.onProfile;
            return host.profile;
          }
          yield* host.onSearch;
          const pages = tool === "gmail.search_emails" ? host.mail : host.events;
          return pages[Number(input.next_page_token ?? 0)];
        });
    }),
  };
  return host;
}
