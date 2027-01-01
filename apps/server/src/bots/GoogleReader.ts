import {
  BriefEntry,
  type BriefSource,
  type BriefSourceRef,
  type GmailPermissions,
} from "@t3tools/contracts";
import type { GoogleAppConnection, GoogleAppReader } from "@t3tools/provider-core/server/driver";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Digest from "effect/crypto/Digest";
import { isInstant, type BriefReadIssue, type BriefSession } from "./BriefReader.ts";

const Text = Schema.optionalKey(Schema.NullOr(Schema.String));
const Profile = Schema.Struct({
  id: Schema.NonEmptyString,
  email: Schema.NonEmptyString.check(Schema.isMaxLength(160)),
});
const MailPage = Schema.Struct({
  next_page_token: Text,
  emails: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      thread_id: Text,
      from_: Schema.String,
      subject: Schema.String,
      snippet: Schema.String,
      labels: Schema.Array(Schema.String),
      email_ts: Text,
    }),
  ),
});
const EventPage = Schema.Struct({
  next_page_token: Text,
  events: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      summary: Schema.String,
      start: Schema.String,
      end: Schema.String,
      start_date: Text,
      end_date: Text,
      end_time_unspecified: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
      status: Text,
      location: Text,
      my_response_status: Text,
      transparency: Text,
    }),
  ),
});
const decodeProfile = Schema.decodeUnknownOption(Profile);
const decodeMail = Schema.decodeUnknownOption(MailPage);
const decodeEvents = Schema.decodeUnknownOption(EventPage);
const decodeEntries = Schema.decodeUnknownOption(Schema.Array(BriefEntry));
const incomplete = Effect.fail("incomplete" as const);
// Decode errors quote the value they reject. Only the category may leave this file.
const orIncomplete = <A>(value: Option.Option<A>) =>
  Option.match(value, { onNone: () => incomplete, onSome: Effect.succeed });

export const profilePrefix = (kind: BriefSource["kind"]) => `${kind}-`;
const pageSize = 50;
const lookupPages = 4;
const dayMs = 24 * 60 * 60 * 1000;
const iso = (at: number) => DateTime.formatIso(DateTime.makeUnsafe(at));
const seconds = (at: number) => Math.floor(at / 1000);

/** The tool documents no format for mail times, so accept only text that names one instant. */
function instant(value: string | null | undefined): number {
  if (!value) return NaN;
  if (/^\d{13}$/.test(value)) return Number(value);
  if (/^\d{10}$/.test(value)) return Number(value) * 1000;
  const text = value.replace(/^(\d{4}-\d\d-\d\d) (?=\d)/, "$1T");
  const header =
    /^(?:[A-Z][a-z]{2}, )?\d{1,2} [A-Z][a-z]{2} \d{4} \d\d:\d\d(?::\d\d)? (?:[+-]\d{4}|GMT)$/;
  return isInstant(text) || header.test(text) ? Date.parse(text) : NaN;
}

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };
const plain = (text: string) =>
  text.replace(/&(amp|lt|gt|quot|#39);/g, (_, name: string) => entities[name]!);
const titleOf = (...names: string[]) =>
  (names.map((name) => name.trim()).find(Boolean) ?? "…").slice(0, 160);

function mailEntry(source: BriefSourceRef, mail: (typeof MailPage.Type)["emails"][number]) {
  const at = instant(mail.email_ts);
  // The search asks for the Inbox. Drafts and other folders are outside what the user approved.
  if (!(at > 0) || !mail.labels.includes("INBOX") || mail.labels.includes("DRAFT")) return null;
  return {
    // A reply answers a thread, so a newer message in it has to change the revision.
    id: mail.thread_id || mail.id,
    revision: at,
    source: source.key,
    title: titleOf(mail.subject, mail.from_),
    excerpt: `${mail.from_}\n${plain(mail.snippet)}`.trim().slice(0, 450),
    at: iso(at),
  } satisfies BriefEntry;
}

function eventTimes(
  event: (typeof EventPage.Type)["events"][number],
  zone: DateTime.TimeZone,
): { start: number; end: number; allDay: boolean } | null {
  const allDay = !!event.start_date && !!event.end_date;
  const midnight = (date: string) =>
    /^\d{4}-\d\d-\d\d$/.test(date)
      ? DateTime.makeZoned(date, { timeZone: zone, adjustForTimeZone: true }).pipe(
          Option.match({ onNone: () => NaN, onSome: DateTime.toEpochMillis }),
        )
      : NaN;
  const at = (date: string | null | undefined, time: string) =>
    allDay ? midnight(date!) : isInstant(time) ? Date.parse(time) : NaN;
  const start = at(event.start_date, event.start);
  // Google fills in a placeholder when an event has no end.
  const end = event.end_time_unspecified ? start : at(event.end_date, event.end);
  return end >= start ? { start, end, allDay } : null;
}

export type ObserveProfile = (
  kind: BriefSource["kind"],
  profile: { key: string; available?: GmailPermissions } | null,
) => Effect.Effect<void>;

export const makeSession = Effect.fn("GoogleReader.makeSession")(function* (
  open: Effect.Effect<GoogleAppConnection, BriefReadIssue, Scope.Scope>,
  find: (ref: BriefSourceRef) => Effect.Effect<BriefSource, BriefReadIssue>,
  observe: ObserveProfile = () => Effect.void,
) {
  const digest = yield* Digest.Digest;
  const scope = yield* Effect.scope;
  const connect = yield* Effect.cached(open.pipe(Scope.provide(scope)));
  const hash = (text: string) =>
    digest
      .digestHex(Digest.sha256, new TextEncoder().encode(text))
      .pipe(Effect.map((hex) => hex.slice(0, 40)));
  const pages = new Map<string, string>();
  const seen = new Map<string, BriefEntry>();

  const lookup = Effect.fn("GoogleReader.identify")(function* (kind: BriefSource["kind"]) {
    const read = yield* connect;
    const reply = yield* read(
      kind === "mail" ? "gmail.get_profile" : "google_calendar.get_profile",
      {},
    );
    const profile = decodeProfile(reply);
    if (Option.isNone(profile)) return yield* Effect.fail("denied" as const);
    const { id, email } = profile.value;
    // The key carries the account, so replies and checkpoints can never pass to another one.
    const key = profilePrefix(kind) + (yield* hash([kind, id, email.toLowerCase()].join("\n")));
    return {
      kind,
      key,
      account: email,
      ...(kind === "mail" && read.mail && { available: read.mail.available }),
    };
  });
  const identify = (kind: BriefSource["kind"]) =>
    lookup(kind).pipe(
      Effect.tap((profile) => observe(kind, profile)),
      Effect.tapError((issue) => (issue === "denied" ? observe(kind, null) : Effect.void)),
    );
  const verified = Effect.fn("GoogleReader.verified")(function* <A>(
    ref: BriefSourceRef,
    work: (read: GoogleAppReader, source: BriefSource) => Effect.Effect<A, BriefReadIssue>,
  ) {
    const source = yield* find(ref);
    const check = identify(source.kind).pipe(
      Effect.filterOrFail(
        (account) => account.key === source.key,
        () => "denied" as const,
      ),
    );
    const read = yield* connect;
    // Empty pages and reply lookups can issue multiple searches inside one logical read.
    const authorize = find(ref).pipe(Effect.andThen(check), Effect.andThen(find(ref)));
    const guarded: GoogleAppReader = (tool, input) =>
      authorize.pipe(
        Effect.mapError((issue) => (issue === "incomplete" ? ("denied" as const) : issue)),
        Effect.andThen(() => read(tool, input)),
      );
    const result = yield* work(guarded, source);
    yield* authorize;
    return result;
  });

  const mailPage = Effect.fn("GoogleReader.mailPage")(function* (
    read: GoogleAppReader,
    source: BriefSource,
    range: string,
    token: string | undefined,
  ) {
    const reply = yield* read("gmail.search_emails", {
      label_ids: ["INBOX"],
      query: `-in:drafts ${range}`.trim(),
      max_results: pageSize,
      ...(token ? { next_page_token: token } : {}),
    });
    const page = yield* orIncomplete(decodeMail(reply));
    const entries = yield* orIncomplete(
      decodeEntries(page.emails.map((mail) => mailEntry(source, mail))),
    );
    for (const entry of entries)
      if (entry.revision > (seen.get(entry.id)?.revision ?? 0)) seen.set(entry.id, entry);
    return { entries, next: page.next_page_token || undefined };
  });
  const eventPage = Effect.fn("GoogleReader.eventPage")(function* (
    read: GoogleAppReader,
    source: BriefSource,
    { since, until, timeZone }: { since: string; until: string; timeZone?: string },
    token: string | undefined,
  ) {
    const zone = yield* orIncomplete(DateTime.zoneMakeNamed(timeZone ?? ""));
    const reply = yield* read("google_calendar.search_events", {
      calendar_id: "primary",
      time_min: since,
      time_max: until,
      timezone_str: timeZone!,
      max_results: pageSize,
      ...(token ? { next_page_token: token } : {}),
    });
    const page = yield* orIncomplete(decodeEvents(reply));
    const entries: BriefEntry[] = [];
    for (const event of page.events) {
      if (event.status === "cancelled" || event.my_response_status === "declined") continue;
      const times = eventTimes(event, zone);
      if (!times) return yield* incomplete;
      const from = Date.parse(since);
      if (
        times.start >= Date.parse(until) ||
        times.end < from ||
        (times.allDay && times.end === from)
      ) {
        // All-day dates move between days when the calendar uses another zone. Nothing else should.
        if (times.allDay || event.end_time_unspecified) continue;
        return yield* incomplete;
      }
      entries.push({
        id: yield* hash(event.id),
        revision: 1,
        source: source.key,
        title: titleOf(event.summary),
        excerpt: (event.location ?? "").slice(0, 450),
        at: iso(times.start),
        end: iso(times.end),
        ...(times.allDay ? { allDay: true as const } : {}),
        ...(event.transparency === "transparent" ? { free: true as const } : {}),
      });
    }
    return { entries, next: page.next_page_token || undefined };
  });

  const session: BriefSession = {
    page: (input) =>
      verified(
        input.source,
        Effect.fn("GoogleReader.page")(function* (read, source) {
          const { offset, since, until } = input;
          let token = pages.get(`${source.key}:${offset}`);
          if (offset && !token) return yield* incomplete;
          // A page can be empty and still lead to more results.
          for (let attempt = 0; attempt < 5; attempt++) {
            const range = `after:${seconds(Date.parse(since))} before:${seconds(Date.parse(until)) + 1}`;
            const { entries, next } =
              source.kind === "mail"
                ? yield* mailPage(read, source, range, token)
                : yield* eventPage(read, source, input, token);
            if (!next) return { entries, next: null };
            if (entries.length) {
              pages.set(`${source.key}:${offset + entries.length}`, next);
              return { entries, next: offset + entries.length };
            }
            token = next;
          }
          return yield* incomplete;
        }),
      ),
    current: (ref, wanted) =>
      verified(
        ref,
        Effect.fn("GoogleReader.current")(function* (read, source) {
          if (source.kind !== "mail") return yield* Effect.fail("denied" as const);
          const left = () => wanted.filter((item) => !seen.has(item.entry));
          const since = Math.min(...left().map((item) => item.revision ?? 0));
          const range = since > dayMs ? `after:${seconds(since - dayMs)}` : "";
          let token: string | undefined;
          // Gmail returns newest first, so the first hit for a thread is its latest message.
          for (let page = 0; page < lookupPages && left().length; page++) {
            token = (yield* mailPage(read, source, range, token)).next;
            if (!token) break;
          }
          if (token && left().length) return yield* incomplete;
          return wanted.flatMap((item) => seen.get(item.entry) ?? []);
        }),
      ),
  };
  return { ...session, identify };
});
