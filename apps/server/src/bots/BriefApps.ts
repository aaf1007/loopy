import {
  BotError,
  type BriefAccess,
  type BriefSource,
  type BriefEntry,
  type BriefDraft,
  type BriefAppsInput,
  type BriefAppsResult,
  type BriefCoverage,
  type BriefDraftInput,
  type BriefSourceRef,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as SqlClient from "effect/sql/SqlClient";
import * as Schema from "effect/Schema";
import * as Bots from "./BotService.ts";
import { conflict } from "./BotStore.ts";
import { hostOffsets } from "./HostTimes.ts";
import {
  isInstant,
  newest,
  openSession,
  readPages,
  type BriefReader,
  type BriefReadIssue,
  type BriefSession,
} from "./BriefReader.ts";
import { decisionsForDay } from "./briefDecisions.ts";

const isBotError = Schema.is(BotError);
const storageError = (error: unknown) =>
  isBotError(error)
    ? error
    : new BotError({ code: "storage", message: "Could not access private drafts on this host." });
const settle = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.scoped, Effect.mapError(storageError));
const invalid = () =>
  new BotError({ code: "invalid", message: "Check the selected sources and time zone." });
const denied = () =>
  new BotError({ code: "denied", message: "Access changed. Select your sources again." });
const uncheckable = (issue: BriefReadIssue) =>
  issue === "denied"
    ? denied()
    : new BotError({
        code: "offline",
        message: "Could not check the original message. Try again.",
      });
const manual = { key: "manual", revision: 1 } as const;
const sourceFor = (access: BriefAccess, ref: BriefSourceRef) =>
  access.sources.find((source) => source.key === ref.key && source.revision === ref.revision);
const dayMs = 24 * 60 * 60 * 1000;

/** The instants a client prints. Calendars can hold many more that no decision mentions. */
function shownTimes({ observedAt, coverage, decisions, entries }: BriefAppsResult) {
  const shown = new Set(
    decisions
      .flatMap((item) => [item, ...item.related])
      .map((ref) => JSON.stringify([ref.source, ref.entry])),
  );
  return [
    observedAt,
    ...coverage.map((item) => (item.state === "checked" ? null : item.lastSuccess)),
    ...decisions.map((item) => item.suggested),
    ...entries
      .filter((item) => shown.has(JSON.stringify([item.source, item.id])))
      .flatMap((item) => [item.at, item.allDay ? null : item.end, item.due, item.meeting?.start]),
  ].filter((at) => at && isInstant(at));
}

type StoredDraft = {
  entry: string;
  entry_revision: number;
  version: number;
  title: string;
  body: string;
  calendar_context: string | null;
  checkout_checked: number;
};
export const draftsFor = Effect.fn("BriefApps.draftsFor")(function* (
  reader: Pick<BriefReader, "current">,
  bot: string,
  ref: BriefSourceRef,
  contextSource?:
    | { known: readonly BriefEntry[] }
    | { authorize: Effect.Effect<void, BotError>; editing: readonly string[] },
) {
  const sql = yield* SqlClient.SqlClient;
  const rows =
    yield* sql<StoredDraft>`SELECT entry,entry_revision,version,title,body,calendar_context,checkout_checked FROM bot_private_drafts
      WHERE bot_id=${bot} AND source=${ref.key} AND source_revision=${ref.revision} ORDER BY updated_at DESC LIMIT 50`;
  const drafts: BriefDraft[] = [];
  const context: BriefEntry[] = [];
  const live = ref.key !== "manual";
  if (live) {
    if (!contextSource) return yield* denied();
    if ("known" in contextSource)
      context.push(...contextSource.known.filter((item) => item.source === ref.key));
    else {
      const wanted = new Map(
        [
          ...contextSource.editing.map((entry) => ({ entry })),
          ...rows.map((row) => ({ entry: row.entry, revision: row.entry_revision })),
        ].map((item) => [item.entry, item]),
      );
      if (wanted.size) {
        yield* contextSource.authorize;
        const reply = yield* Effect.result(reader.current(ref, [...wanted.values()]));
        // Without a fresh check, even the saved text could belong to an account that lost access.
        if (reply._tag === "Failure") return { drafts, context, issue: reply.failure };
        context.push(
          ...reply.success.filter((item) => item.source === ref.key && wanted.has(item.id)),
        );
      }
    }
  }
  for (const row of rows) {
    const current = context.find((item) => item.id === row.entry);
    const missing = live && !current;
    if (missing && contextSource && "known" in contextSource) continue;
    drafts.push({
      source: { key: ref.key, revision: ref.revision },
      entry: row.entry,
      entryRevision: row.entry_revision,
      title: row.title,
      version: row.version,
      text: row.body,
      ...(row.checkout_checked ? { checkoutChecked: true as const } : {}),
      ...(row.calendar_context ? { calendarContext: row.calendar_context } : {}),
      review: live && current?.revision !== row.entry_revision,
      ...(missing ? { missing } : {}),
    });
  }
  return { drafts, context, issue: null };
});

export const make = Effect.fn("BriefApps.make")(function* (reader: BriefReader) {
  const bots = yield* Bots.BotService;
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const recheck = Effect.fn("BriefApps.recheck")(function* (
    input: { id: string; revision: number },
    access: BriefAccess,
  ) {
    yield* bots.requireRevision(input);
    const latest = yield* reader.access;
    if (latest.version !== access.version || latest.google?.version !== access.google?.version)
      return yield* denied();
  });
  const checkpoint = Effect.fn("BriefApps.checkpoint")(function* (
    bot: string,
    ref: BriefSourceRef,
  ) {
    const [row] = yield* sql<{
      checked_at: string;
    }>`SELECT checked_at FROM bot_brief_checks WHERE bot_id=${bot} AND source=${ref.key} AND source_revision=${ref.revision}`;
    return row?.checked_at ?? null;
  });
  const readSource = Effect.fn("BriefApps.readSource")(function* (
    session: BriefSession,
    bot: string,
    source: BriefSource,
    observedAt: string,
    start: string,
    end: string,
    authorize: Effect.Effect<void, BotError>,
    timeZone: string,
  ) {
    const previous = yield* checkpoint(bot, source);
    const since =
      source.kind === "calendar"
        ? start
        : (previous ?? DateTime.formatIso(DateTime.makeUnsafe(Date.parse(observedAt) - dayMs)));
    const until = source.kind === "calendar" ? end : observedAt;
    const { entries, state } = yield* readPages(session, source, since, until, authorize, timeZone);
    const coverage: BriefCoverage = {
      key: source.key,
      state,
      lastSuccess: state === "checked" ? observedAt : previous,
      since,
    };
    return { source, coverage, entries, previous };
  });
  const read = Effect.fn("BriefApps.read")(function* (input: BriefAppsInput) {
    yield* bots.requireRevision(input);
    const access = yield* reader.access;
    const selected: BriefSource[] = [];
    for (const ref of input.sources) {
      const source = sourceFor(access, ref);
      if (!source) return yield* denied();
      if (selected.some((item) => item.kind === source.kind || item.sample !== source.sample))
        return yield* invalid();
      selected.push(source);
    }
    if (input.selectedTextId && !input.selectedText) return yield* invalid();
    if (input.selectedText && (!input.selectedText.trim() || selected.length))
      return yield* invalid();
    const zone = yield* DateTime.zoneMakeNamedEffect(input.timeZone).pipe(Effect.mapError(invalid));
    const at = yield* DateTime.now;
    const now = DateTime.toEpochMillis(at);
    const observedAt = DateTime.formatIso(at);
    const day = DateTime.startOf(DateTime.setZone(at, zone), "day");
    const start = DateTime.formatIso(day);
    const end = DateTime.formatIso(DateTime.add(day, { days: 1 }));
    const authorize = recheck(input, access);
    const session = yield* openSession(reader, authorize);
    const readings = yield* Effect.forEach(selected, (source) =>
      readSource(session, input.id, source, observedAt, start, end, authorize, input.timeZone),
    );
    const messages = readings.find((item) => item.source.kind === "mail");
    const agenda = readings.find((item) => item.source.kind === "calendar");
    const mail = messages?.entries ?? [];
    const calendar = agenda?.entries ?? [];
    if (input.selectedText)
      mail.push({
        id: input.selectedTextId ?? (yield* random.uuidV4()),
        source: "manual",
        revision: 1,
        title: input.selectedText.trim().split("\n")[0]!.slice(0, 80),
        excerpt: input.selectedText.trim().slice(0, 450),
        at: observedAt,
      });
    const readable =
      messages &&
      (messages.coverage.state === "checked" || messages.coverage.state === "truncated");
    const saved = !selected.length
      ? yield* draftsFor(reader, input.id, manual)
      : readable
        ? // The checkpoint only covers new mail. Refresh the source of an open edit without receiving its text.
          yield* draftsFor(session, input.id, messages.source, {
            authorize,
            editing: input.editing ?? [],
          })
        : { drafts: [], context: [], issue: null };
    if (messages && saved.issue) {
      messages.coverage = {
        ...messages.coverage,
        state: saved.issue,
        lastSuccess: messages.previous,
      };
      // Access ended during this read, so its earlier pages go too.
      if (saved.issue === "denied") mail.length = 0;
    }
    const currentMail = newest([...mail, ...saved.context]);
    const entries = [...currentMail, ...calendar];
    const decisions = decisionsForDay({
      mail: currentMail,
      calendar,
      complete: agenda?.coverage.state === "checked",
      now,
      start: Date.parse(start),
      end: Date.parse(end),
    });
    const result: BriefAppsResult = {
      observedAt,
      version: access.version,
      ...(access.google && selected.some((source) => !source.sample)
        ? { googleVersion: access.google.version }
        : {}),
      coverage: readings.map((item) => item.coverage),
      decisions,
      drafts: saved.drafts,
      entries,
    };
    yield* sql.withTransaction(
      Effect.gen(function* () {
        for (const { coverage, source } of readings)
          if (coverage.state === "checked") {
            yield* sql`INSERT INTO bot_brief_checks (bot_id,source,source_revision,checked_at)
          VALUES(${input.id},${source.key},${source.revision},${observedAt})
          ON CONFLICT(bot_id,source,source_revision) DO UPDATE SET checked_at=MAX(checked_at,excluded.checked_at)`;
          }
        yield* recheck(input, access);
      }),
    );
    return { ...result, hostOffsetsMs: hostOffsets(input.timeZone, shownTimes(result)) };
  }, settle);
  const writeDraft = Effect.fn("BriefApps.writeDraft")(function* (input: BriefDraftInput) {
    yield* bots.requireRevision(input);
    const access = yield* reader.access;
    const ref = input.source;
    const isManual = ref.key === "manual" && ref.revision === 1;
    let title = input.entry;
    if (!isManual) {
      const source = sourceFor(access, ref);
      if (!source || source.kind !== "mail") return yield* denied();
      if (input.change.type === "keep") {
        const session = yield* openSession(reader, recheck(input, access));
        const [current] = yield* session
          .current(source, [{ entry: input.entry, revision: input.entryRevision }])
          .pipe(Effect.mapError(uncheckable));
        if (!current) return yield* denied();
        if (current.revision !== input.entryRevision) return yield* conflict();
        title = current.title;
      }
    } else if (input.change.type === "keep") {
      title = input.change.text.trim().slice(0, 80);
    }
    const updatedAt = DateTime.formatIso(yield* DateTime.now);
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        // Replacing the row gives recreations a fresh version, even after another device discarded it.
        if (input.version || input.change.type === "discard") {
          const deleted = yield* sql`DELETE FROM bot_private_drafts
            WHERE bot_id=${input.id} AND source=${ref.key} AND source_revision=${ref.revision}
            AND entry=${input.entry} AND version=${input.version} RETURNING version`;
          if (!deleted.length) return yield* conflict();
        }
        if (input.change.type === "discard") {
          yield* recheck(input, access);
          return null;
        }
        const text = input.change.text;
        const context = isManual ? null : (input.change.calendarContext ?? null);
        const checked = !isManual && input.change.checkoutChecked;
        if (!text.trim()) return yield* invalid();
        const [created] = yield* sql<{ version: number }>`INSERT INTO bot_private_drafts
          (bot_id,source,source_revision,entry,entry_revision,title,body,calendar_context,checkout_checked,updated_at)
          VALUES(${input.id},${ref.key},${ref.revision},${input.entry},${input.entryRevision},${title},${text},${context},${checked ? 1 : 0},${updatedAt})
          ON CONFLICT DO NOTHING RETURNING version`;
        if (!created) return yield* conflict();
        yield* recheck(input, access);
        return {
          source: ref,
          entry: input.entry,
          entryRevision: input.entryRevision,
          version: created.version,
          text,
          review: false,
          ...(context ? { calendarContext: context } : {}),
          ...(checked ? { checkoutChecked: true as const } : {}),
          title,
        } satisfies BriefDraft;
      }),
    );
  }, settle);
  return { read, writeDraft, changes: reader.changes };
});
