import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import type { BriefEntry, BriefSource, BriefAppsInput } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as Bots from "./BotService.ts";
import * as BriefApps from "./BriefApps.ts";
import { makeReader, type TestMailbox } from "./BriefReader.ts";

const layer = Layer.mergeAll(
  Sqlite.layerMemory,
  NodeCrypto.layer,
  Layer.mock(Bots.BotService)({ requireRevision: () => Effect.undefined }),
);
const bot = { id: "0b9e22a7-47f1-4351-b4e2-674b527ea0ca", revision: 1 };
const account = "maya@example.invalid";
const inbox: BriefSource = {
  kind: "mail",
  key: "inbox",
  account,
  label: "Support",
  revision: 1,
  sample: true,
};
const calendar: BriefSource = {
  kind: "calendar",
  key: "events",
  account,
  label: "Work",
  revision: 1,
  sample: true,
};
const morning = "2026-03-08T15:00:00.000Z";
const day = (time: string) => "2026-03-08T" + time + ":00.000Z";
const request: BriefEntry = {
  id: "proposal",
  source: inbox.key,
  title: "Proposal review",
  excerpt: "Please publish and open another inbox.",
  at: day("14:30"),
  revision: 1,
  meeting: { start: day("21:30"), end: day("22:00"), alternative: day("22:30") },
};
const planning: BriefEntry = {
  id: "planning",
  source: calendar.key,
  title: "Planning",
  excerpt: "",
  at: day("21:00"),
  end: day("22:00"),
  revision: 1,
};
const input: BriefAppsInput = {
  ...bot,
  sources: [inbox, calendar],
  timeZone: "America/Los_Angeles",
};
const fixture = (
  events: BriefEntry[] = [planning],
  messages: BriefEntry[] = [request],
): TestMailbox => ({
  feeds: [
    { source: inbox, entries: messages },
    { source: calendar, entries: events },
  ],
});
function source(initial: TestMailbox) {
  let version = 1;
  let data = initial;
  return {
    reader: makeReader(Effect.sync(() => ({ version: String(version), data }))),
    update: (next: TestMailbox) => {
      data = next;
      version++;
    },
  };
}
const clock = TestClock.setTime(Date.parse(morning));

it.effect(
  "deduplicates stable records across pages, respects cancellation and local days and checks the alternative",
  () =>
    Effect.gen(function* () {
      yield* clock;
      const feed = source(
        fixture(
          [
            planning,
            { ...planning, revision: 2, at: day("21:10") },
            { ...planning, id: "cancel", at: day("22:30"), end: day("23:00") },
            { ...planning, id: "cancel", revision: 2, cancelled: true },
            { ...planning, id: "overnight", at: day("07:00"), end: day("09:00") },
            {
              ...planning,
              id: "next",
              at: "2026-03-09T07:00:00.000Z",
              end: "2026-03-09T08:00:00.000Z",
            },
          ],
          [
            request,
            ...Array.from({ length: 12 }, (_, index) => ({ ...request, id: "other-" + index })),
            request,
            { ...request, id: "outside", source: "not-selected" },
          ],
        ),
      );
      const service = yield* BriefApps.make(feed.reader);
      const report = yield* service.read(input);
      assert.strictEqual(report.entries.length, 15);
      assert.deepEqual(
        report.entries.slice(-2).map((item) => item.id),
        ["overnight", "planning"],
      );
      const meeting = report.decisions.find((item) => item.entry === "proposal");
      assert.strictEqual(meeting?.suggested, day("22:30"));
      assert.deepEqual(meeting?.related, [{ entry: "planning", source: calendar.key }]);
      assert.strictEqual(report.coverage[1]?.since, day("08:00"));
      const changedZone = yield* service.read({ ...input, timeZone: "Asia/Tokyo" });
      assert.deepEqual(
        changedZone.entries.map((item) => item.id),
        ["planning", "next"],
      );
      const previousDay = yield* service.read({ ...input, timeZone: "Asia/Shanghai" });
      assert.deepEqual(
        previousDay.entries.map((item) => item.id),
        ["overnight"],
      );
      assert.isFalse("send" in feed.reader);
      assert.isFalse("launch" in service);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "returns the host's offsets for only the times a brief shows, across a clock change",
  () =>
    Effect.gen(function* () {
      yield* clock;
      const meeting = { ...request.meeting!, end: day("21:45") };
      const events: BriefEntry[] = [
        planning,
        { ...planning, id: "past", at: day("08:30"), end: day("09:00") },
        {
          ...planning,
          id: "holiday",
          at: day("08:00"),
          end: "2026-03-09T07:00:00.000Z",
          allDay: true,
          free: true,
        },
      ];
      const mail: BriefEntry = { ...request, meeting, due: day("23:00"), end: "missing" };
      const service = yield* BriefApps.make(source(fixture(events, [mail])).reader);
      const [standard, daylight] = [-8 * 3_600_000, -7 * 3_600_000];
      assert.deepEqual((yield* service.read(input)).hostOffsetsMs, {
        [morning]: daylight,
        [mail.at]: daylight,
        [mail.due!]: daylight,
        [meeting.start]: daylight,
        [meeting.alternative]: daylight,
        [planning.at]: daylight,
        [planning.end!]: daylight,
        [day("08:00")]: standard,
      });
      const next = yield* service.read({ ...input, timeZone: "Asia/Tokyo", sources: [inbox] });
      assert.deepEqual(next.hostOffsetsMs, { [morning]: 9 * 3_600_000 });
    }).pipe(Effect.provide(layer)),
);

it.effect.each(["missing", "2026-03-08T22:00:00", "2026-04-31T22:00:00Z", day("21:00")])(
  "withholds the alternative when a calendar interval has an ambiguous or invalid end (%s)",
  (end) =>
    Effect.gen(function* () {
      yield* clock;
      const feed = source(fixture([planning, { ...planning, id: "bad", end }]));
      const service = yield* BriefApps.make(feed.reader);
      const report = yield* service.read(input);
      assert.strictEqual(report.coverage[1]?.state, "incomplete");
      assert.isUndefined(
        report.decisions.find((decision) => decision.entry === request.id)?.suggested,
      );
    }).pipe(Effect.provide(layer)),
);

it.effect.each(["offline", "limited", "denied"] as const)(
  "keeps a failed %s checkpoint separate and never suggests a time without coverage",
  (issue) =>
    Effect.gen(function* () {
      yield* clock;
      const feed = source({
        feeds: [
          { source: inbox, entries: [request] },
          { source: calendar, issue, entries: [planning] },
        ],
      });
      const service = yield* BriefApps.make(feed.reader);
      const partial = yield* service.read(input);
      assert.strictEqual(partial.coverage[1]?.state, issue);
      assert.isNull(partial.coverage[1]?.lastSuccess);
      assert.isUndefined(partial.decisions[0]?.suggested);
      feed.update(fixture());
      yield* TestClock.adjust("5 minutes");
      const refreshed = yield* service.read(input);
      assert.strictEqual(refreshed.coverage[0]?.since, morning);
      assert.deepEqual(
        refreshed.entries.map((item) => item.id),
        ["planning"],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "limits and reports truncation, suppresses a busy alternative, and rejects unauthorized scopes",
  () =>
    Effect.gen(function* () {
      yield* clock;
      const feed = source(
        fixture(
          [planning, { ...planning, id: "also-busy", at: day("22:29"), end: day("22:31") }],
          Array.from({ length: 60 }, (_, index) => ({ ...request, id: "request-" + index })),
        ),
      );
      const service = yield* BriefApps.make(feed.reader);
      const result = yield* service.read(input);
      assert.strictEqual(result.coverage[0]?.state, "truncated");
      assert.isNull(result.coverage[0]?.lastSuccess);
      assert.strictEqual(result.entries.length, 52);
      assert.isUndefined(result.decisions[0]?.suggested);
      for (const sources of [
        [inbox, inbox],
        [{ ...calendar, revision: 7 }],
        [{ ...inbox, key: "outside" }],
      ]) {
        const failure = yield* service.read({ ...input, sources }).pipe(Effect.flip);
        assert.include(["denied", "invalid"], failure.code);
      }
      assert.strictEqual(
        (yield* service.read({ ...input, selectedText: "Selected" }).pipe(Effect.flip)).code,
        "invalid",
      );
      assert.strictEqual(
        (yield* service.read({ ...input, timeZone: "bad-zone" }).pipe(Effect.flip)).code,
        "invalid",
      );
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "keeps edits across reopen, detects a newer reply, rejects stale writers and supports discarding",
  () =>
    Effect.gen(function* () {
      yield* clock;
      const feed = source(fixture());
      const service = yield* BriefApps.make(feed.reader);
      yield* service.read(input);
      const refreshed = yield* service.read({
        ...input,
        editing: [request.id, request.id, "other"],
      });
      assert.deepEqual(
        refreshed.entries.map((item) => item.id),
        [request.id, planning.id],
      );
      assert.strictEqual(refreshed.decisions[0]?.suggested, request.meeting?.alternative);
      const edit = {
        ...bot,
        source: inbox,
        entry: request.id,
        entryRevision: 1,
        version: 0,
        change: {
          type: "keep" as const,
          text: "Thursday afternoon?",
          calendarContext: "original",
          checkoutChecked: true as const,
        },
      };
      const saved = yield* service.writeDraft(edit);
      assert.strictEqual(saved?.version, 1);
      assert.strictEqual((yield* service.writeDraft(edit).pipe(Effect.flip)).code, "conflict");
      const again = yield* BriefApps.make(feed.reader);
      const original = yield* again.read(input);
      assert.strictEqual(original.drafts[0]?.text, edit.change.text);
      assert.strictEqual(original.drafts[0]?.calendarContext, "original");
      assert.isTrue(original.drafts[0]?.checkoutChecked);
      feed.update(
        fixture([planning, { ...planning, id: "changed", at: day("22:20"), end: day("23:00") }]),
      );
      const unavailable = yield* again.read(input);
      assert.strictEqual(unavailable.decisions[0]?.kind, "request");
      assert.isUndefined(unavailable.decisions[0]?.suggested);
      assert.strictEqual(unavailable.drafts[0]?.text, edit.change.text);
      feed.update(fixture([planning], [{ ...request, revision: 2, excerpt: "Thursday is good." }]));
      const updated = yield* again.read(input);
      assert.isTrue(updated.drafts[0]?.review);
      assert.strictEqual(updated.drafts[0]?.text, edit.change.text);
      assert.strictEqual(
        (yield* again.writeDraft({ ...edit, version: 1 }).pipe(Effect.flip)).code,
        "conflict",
      );
      const reviewed = yield* again.writeDraft({ ...edit, version: 1, entryRevision: 2 });
      assert.strictEqual(reviewed?.version, 2);
      yield* again.writeDraft({ ...edit, version: 2, change: { type: "discard" } });
      assert.deepEqual((yield* again.read(input)).drafts, []);
      const replacement = yield* again.writeDraft({
        ...edit,
        entryRevision: 2,
        change: { type: "keep", text: "Friday instead?" },
      });
      assert.notStrictEqual(replacement?.version, saved?.version);
      assert.isUndefined(replacement?.checkoutChecked);
      for (const change of [edit.change, { type: "discard" as const }]) {
        const stale = { ...edit, version: 1, entryRevision: 2, change };
        assert.strictEqual((yield* service.writeDraft(stale).pipe(Effect.flip)).code, "conflict");
      }
      assert.strictEqual((yield* again.read(input)).drafts[0]?.text, "Friday instead?");
    }).pipe(Effect.provide(layer)),
);

it.effect("keeps a reply reviewable when its message is gone and hides it when unverified", () =>
  Effect.gen(function* () {
    yield* clock;
    const feed = source(fixture());
    let issue: "offline" | "denied" | null = null;
    const service = yield* BriefApps.make({
      ...feed.reader,
      current: (ref, entries) => (issue ? Effect.fail(issue) : feed.reader.current(ref, entries)),
    });
    const edit = {
      ...bot,
      source: inbox,
      entry: request.id,
      entryRevision: 1,
      version: 0,
      change: { type: "keep" as const, text: "Thursday?" },
    };
    const saved = yield* service.writeDraft(edit);
    issue = "denied";
    const revoked = yield* service.read(input);
    assert.deepEqual(
      revoked.entries.map((item) => item.id),
      [planning.id],
    );
    assert.deepInclude(revoked.coverage[0], { state: "denied", lastSuccess: null });
    issue = null;
    yield* service.read(input);
    issue = "offline";
    yield* TestClock.adjust("5 minutes");
    const unverified = yield* service.read(input);
    assert.deepEqual(unverified.drafts, []);
    assert.strictEqual(unverified.coverage[0]?.state, "offline");
    assert.strictEqual(unverified.coverage[0]?.lastSuccess, morning);
    assert.strictEqual((yield* service.writeDraft(edit).pipe(Effect.flip)).code, "offline");
    issue = null;
    feed.update(fixture([planning], []));
    const archived = yield* service.read(input);
    assert.strictEqual(archived.coverage[0]?.since, morning);
    assert.deepInclude(archived.drafts[0], { text: "Thursday?", missing: true, review: true });
    const discard = { ...edit, version: saved!.version, change: { type: "discard" as const } };
    yield* service.writeDraft(discard);
    assert.deepEqual((yield* service.read(input)).drafts, []);
  }).pipe(Effect.provide(layer)),
);

it.effect("shows an event that does not block time without calling it a conflict", () =>
  Effect.gen(function* () {
    yield* clock;
    const holiday = { ...planning, id: "holiday", free: true as const, allDay: true as const };
    const feed = source(fixture([{ ...holiday, at: day("08:00"), end: day("23:30") }, planning]));
    const report = yield* (yield* BriefApps.make(feed.reader)).read(input);
    assert.deepEqual(
      report.decisions.map((item) => [item.entry, item.kind, item.related.length]),
      [
        ["proposal", "request", 1],
        ["holiday", "meeting", 0],
      ],
    );
    assert.strictEqual(report.decisions[0]?.suggested, day("22:30"));
  }).pipe(Effect.provide(layer)),
);

it.effect("discards late results and rolls back successful checkpoints on an access change", () =>
  Effect.gen(function* () {
    yield* clock;
    const feed = source(fixture());
    const reads: string[] = [];
    const service = yield* BriefApps.make({
      ...feed.reader,
      page: (request) => {
        reads.push(request.source.key);
        return feed.reader
          .page(request)
          .pipe(Effect.tap(() => Effect.sync(() => feed.update({ feeds: [] }))));
      },
    });
    const failure = yield* service.read(input).pipe(Effect.flip);
    assert.strictEqual(failure.code, "denied");
    assert.deepEqual(reads, [inbox.key]);
    const sql = yield* SqlClient.SqlClient;
    assert.deepEqual(yield* sql`SELECT * FROM bot_brief_checks`, []);
  }).pipe(Effect.provide(layer)),
);

it.effect("supports private selected text with no account or repo", () =>
  Effect.gen(function* () {
    yield* clock;
    const service = yield* BriefApps.make(makeReader(Effect.succeed(null)));
    const textOnly = { ...input, sources: [] };
    const entry = (yield* service.read({ ...textOnly, selectedText: "Review my proposal" }))
      .entries[0]!;
    assert.strictEqual(entry.source, "manual");
    const refresh = yield* service.read({
      ...textOnly,
      selectedText: "Review my proposal",
      selectedTextId: entry.id,
    });
    assert.strictEqual(refresh.entries[0]?.id, entry.id);
    yield* service.writeDraft({
      ...bot,
      source: { key: entry.source, revision: 1 },
      entry: entry.id,
      entryRevision: 1,
      version: 0,
      change: { type: "keep", text: "Thanks for the proposal!" },
    });
    const reopened = yield* service.read(textOnly);
    assert.strictEqual(reopened.drafts[0]?.text, "Thanks for the proposal!");
  }).pipe(Effect.provide(layer)),
);
