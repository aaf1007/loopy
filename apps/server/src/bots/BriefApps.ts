import {
  BotError,
  BriefMail,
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
import * as GoogleBrief from "./GoogleBrief.ts";
import { conflict } from "./BotStore.ts";
import {
  newest,
  openSession,
  readPages,
  type BriefReader,
  type BriefReadIssue,
  type BriefSession,
} from "./BriefReader.ts";
import { decisionsForDay, withBriefTimes } from "./briefDecisions.ts";

const isBotError = Schema.is(BotError);
const mailRecord = Schema.fromJsonString(BriefMail);
const encodeMail = Schema.encodeEffect(mailRecord);
const decodeMail = Schema.decodeEffect(mailRecord);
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
const sourceFor = (access: BriefAccess, ref: BriefSourceRef, botId: string) =>
  access.sources.find(
    (source) =>
      source.key === ref.key &&
      source.revision === ref.revision &&
      (source.sample || source.botIds?.includes(botId)),
  );
const dayMs = 24 * 60 * 60 * 1000;

type StoredDraft = {
  entry: string;
  entry_revision: number;
  version: number;
  title: string;
  body: string;
  calendar_context: string | null;
  checkout_checked: number;
  mail_review: string | null;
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
    yield* sql<StoredDraft>`SELECT entry,entry_revision,version,title,body,calendar_context,checkout_checked,mail_review FROM bot_private_drafts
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
      ...(row.mail_review !== null ? { mail: yield* decodeMail(row.mail_review) } : {}),
      ...(row.checkout_checked ? { checkoutChecked: true as const } : {}),
      ...(row.calendar_context ? { calendarContext: row.calendar_context } : {}),
      review: live && current?.revision !== row.entry_revision,
      ...(missing ? { missing } : {}),
    });
  }
  return { drafts, context, issue: null };
});

export const make = Effect.fn("BriefApps.make")(function* (
  base: BriefReader,
  google?: GoogleBrief.Service,
) {
  const reader = google ? GoogleBrief.withGoogle(base, google) : base;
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
    input: BriefAppsInput,
    source: BriefSource,
    window: { observedAt: string; start: string; end: string },
    authorize: Effect.Effect<void, BotError>,
  ) {
    const { observedAt, start, end } = window;
    const { timeZone, previewGoogleVersion } = input;
    const previous = previewGoogleVersion ? null : yield* checkpoint(input.id, source);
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
      const source = sourceFor(access, ref, input.id);
      if (!source) return yield* denied();
      if (ref.readGrant !== undefined) {
        const grant = source.readGrants?.find((g) => g.id === input.id);
        if (source.sample || (grant?.version ?? null) !== ref.readGrant) return yield* denied();
      }
      if (selected.some((item) => item.kind === source.kind || item.sample !== source.sample))
        return yield* invalid();
      selected.push(source);
    }
    const { previewGoogleVersion } = input;
    if (
      previewGoogleVersion &&
      (access.google?.unavailable ||
        access.google?.version !== previewGoogleVersion ||
        selected.length !== 1 ||
        selected[0]?.sample ||
        input.editing)
    )
      return yield* denied();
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
      readSource(session, input, source, { observedAt, start, end }, authorize),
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
        ? yield* draftsFor(
            session,
            input.id,
            messages.source,
            // A chat preview covers the current window. An incremental brief must also refresh older edits.
            previewGoogleVersion ? { known: mail } : { authorize, editing: input.editing ?? [] },
          )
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
    if (previewGoogleVersion) {
      yield* recheck(input, access);
      return withBriefTimes(result, input.timeZone);
    }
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
    return withBriefTimes(result, input.timeZone);
  }, settle);
  const writeDraft = Effect.fn("BriefApps.writeDraft")(function* (input: BriefDraftInput) {
    yield* bots.requireRevision(input);
    const access = yield* reader.access;
    const ref = input.source;
    const isManual = ref.key === "manual" && ref.revision === 1;
    const { change } = input;
    let title = input.entry;
    let mail: BriefMail | undefined;
    const remove = change.type === "discard" || change.type === "dismissMail";
    if (!isManual) {
      const source = sourceFor(access, ref, input.id);
      if (!source || source.kind !== "mail") return yield* denied();
      const currentTitle = Effect.gen(function* () {
        const session = yield* openSession(reader, recheck(input, access));
        const [current] = yield* session
          .current(source, [{ entry: input.entry, revision: input.entryRevision }])
          .pipe(Effect.mapError(uncheckable));
        if (!current || current.source !== source.key || current.id !== input.entry)
          return yield* denied();
        if (current.revision !== input.entryRevision) return yield* conflict();
        return current.title;
      });
      if (change.type === "reviewMail" || change.type === "confirmMail") {
        const { envelope, text } = change;
        if (!google || source.sample || source.key !== envelope.key) return yield* denied();
        const bot = { id: input.id, revision: input.revision };
        const request = { bot, envelope, text };
        mail = { envelope, state: "review", botRevision: bot.revision };
        if (change.type === "confirmMail") {
          const { version, entry, entryRevision } = input;
          const reviewed = yield* encodeMail(mail);
          const attempted = yield* encodeMail({ ...mail, state: "unknown" });
          const [row] = yield* sql<{ title: string }>`SELECT title FROM bot_private_drafts
            WHERE bot_id=${bot.id} AND version=${version} AND source=${ref.key} AND source_revision=${ref.revision}
            AND entry=${entry} AND entry_revision=${entryRevision} AND body=${text} AND mail_review=${reviewed}`;
          if (!row) return yield* conflict();
          // The version is a unique, never-reused row id. Any edit or discard replaces it.
          const advance = (before: string, after: string) =>
            sql`UPDATE bot_private_drafts SET mail_review=${after}
             WHERE version=${version} AND mail_review=${before} RETURNING version`.pipe(
              Effect.filterOrFail((rows) => rows.length === 1, conflict),
              Effect.mapError(storageError),
            );
          const claim = advance(reviewed, attempted).pipe(
            Effect.andThen(recheck(input, access)),
            sql.withTransaction,
            Effect.mapError(storageError),
          );
          const confirmed = yield* encodeMail({ ...mail, state: "confirmed" });
          const delivered = yield* google.dispatch(
            request,
            claim,
            currentTitle.pipe(Effect.asVoid),
          );
          const recorded =
            delivered === "confirmed" && (yield* Effect.isSuccess(advance(attempted, confirmed)));
          return {
            source: ref,
            entry,
            entryRevision,
            version,
            title: row.title,
            text,
            review: false,
            mail: { ...mail, state: recorded ? "confirmed" : "unknown" },
          } satisfies BriefDraft;
        }
        yield* google.authorizeMail(request);
      }
      if (!remove) title = yield* currentTitle;
    } else if (change.type === "keep") {
      title = change.text.trim().slice(0, 80);
    } else if (change.type !== "discard") return yield* denied();
    const encoded = mail ? yield* encodeMail(mail) : null;
    const updatedAt = DateTime.formatIso(yield* DateTime.now);
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        // Replacing the row gives recreations a fresh version, even after another device discarded it.
        if (input.version || remove) {
          const [deleted] = yield* sql<{
            mail_review: string | null;
          }>`DELETE FROM bot_private_drafts
            WHERE bot_id=${input.id} AND source=${ref.key} AND source_revision=${ref.revision}
            AND entry=${input.entry} AND version=${input.version} RETURNING mail_review`;
          if (!deleted) return yield* conflict();
          const prior =
            deleted.mail_review !== null ? yield* decodeMail(deleted.mail_review) : null;
          if (
            change.type === "dismissMail"
              ? prior?.state !== change.state
              : prior && prior.state !== "review"
          )
            return yield* conflict();
        }
        if (remove) {
          yield* recheck(input, access);
          return null;
        }
        const text = change.text;
        const context =
          !isManual && change.type === "keep" ? (change.calendarContext ?? null) : null;
        const checked = !isManual && change.type === "keep" && change.checkoutChecked;
        if (!text.trim()) return yield* invalid();
        const [created] = yield* sql<{ version: number }>`INSERT INTO bot_private_drafts
          (bot_id,source,source_revision,entry,entry_revision,title,body,calendar_context,checkout_checked,updated_at,mail_review)
          VALUES(${input.id},${ref.key},${ref.revision},${input.entry},${input.entryRevision},${title},${text},${context},${checked ? 1 : 0},${updatedAt},${encoded})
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
          ...(mail && { mail }),
          ...(context ? { calendarContext: context } : {}),
          ...(checked ? { checkoutChecked: true as const } : {}),
          title,
        } satisfies BriefDraft;
      }),
    );
  }, settle);
  return { read, writeDraft, changes: reader.changes };
});
