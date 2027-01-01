import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
  BotError,
  type BriefAccess,
  type BriefAppsInput,
  type GmailMessage,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as Bots from "./BotService.ts";
import * as BriefApps from "./BriefApps.ts";
import { makeReader } from "./BriefReader.ts";
import * as GoogleBrief from "./GoogleBrief.ts";
import { clock, event, googleHost, mail, maya, now, omar } from "./googleFixture.ts";

const layer = Layer.mergeAll(
  Sqlite.layerMemory,
  NodeCrypto.layer,
  Layer.mock(Bots.BotService)({ requireRevision: () => Effect.undefined }),
  Layer.effect(
    ServerSecretStore.ServerSecretStore,
    Effect.sync(() => {
      const files = new Map<string, Uint8Array>();
      return Layer.mock(ServerSecretStore.ServerSecretStore)({
        get: (name) => Effect.sync(() => Option.fromNullishOr(files.get(name))),
        set: (name, value) => Effect.sync(() => void files.set(name, value)),
      });
    }).pipe(
      Effect.flatMap((mock) =>
        Effect.service(ServerSecretStore.ServerSecretStore).pipe(Effect.provide(mock)),
      ),
    ),
  ),
);
const bot = { id: "0b9e22a7-47f1-4351-b4e2-674b527ea0ca", revision: 1 };
const setup = Effect.fn("test.setup")(function* (host: ReturnType<typeof googleHost>) {
  yield* clock;
  const service = yield* GoogleBrief.makeWith(host.open);
  const reader = GoogleBrief.withGoogle(makeReader(Effect.succeed(null)), service);
  const connect = Effect.gen(function* () {
    const found = yield* service.manage({ action: "check" });
    const keys = found.flatMap((item) => (item.found ? [item.found.key] : []));
    yield* service.manage({
      action: "connect",
      keys,
      grant: { ...bot, version: (yield* service.access).version },
    });
    return yield* reader.access;
  });
  const input = ({ sources }: BriefAccess): BriefAppsInput => ({
    ...bot,
    sources: sources.map(({ key, revision }) => ({ key, revision })),
    timeZone: "America/Los_Angeles",
  });
  return { service, reader, connect, input, apps: yield* BriefApps.make(reader) };
});

it.effect.each(["mail", "calendar"] as const)(
  "previews only the chosen %s without consuming the morning brief",
  (kind) =>
    Effect.gen(function* () {
      const host = googleHost();
      host.events = [{ events: [event("check-in", now, "2026-03-08T16:00:00Z")] }];
      const { apps, service, connect, input } = yield* setup(host);
      const access = yield* connect;
      const source = access.sources.find((item) => item.kind === kind)!;
      const request = {
        ...input(access),
        sources: [{ key: source.key, revision: source.revision }],
        previewGoogleVersion: access.google!.version,
      };
      const sql = yield* SqlClient.SqlClient;
      const from = host.calls.length;
      const before = yield* apps.read(request);
      assert.lengthOf(before.entries, 1);
      assert.isTrue(before.entries.every((entry) => entry.source === source.key));
      assert.deepEqual(yield* sql`SELECT * FROM bot_brief_checks`, []);
      const { previewGoogleVersion, ...normal } = request;
      yield* apps.read(normal);
      const saved = yield* sql`SELECT * FROM bot_brief_checks`;
      assert.lengthOf(saved, 1);
      yield* TestClock.setTime(Date.parse(now) + 60000);
      const again = yield* apps.read(request);
      assert.lengthOf(again.entries, 1);
      assert.strictEqual(
        again.coverage[0]!.since,
        kind === "mail" ? "2026-03-07T15:01:00.000Z" : "2026-03-08T08:00:00.000Z",
      );
      assert.deepEqual(yield* sql`SELECT * FROM bot_brief_checks`, saved);
      assert.isTrue(
        host.calls
          .slice(from)
          .every(([name]) => name.startsWith(kind === "mail" ? "gmail." : "google_calendar.")),
      );
      yield* service.manage({
        action: "revoke",
        key: source.key,
        grant: { ...bot, version: previewGoogleVersion },
      });
      yield* connect;
      const count = host.calls.length;
      assert.strictEqual((yield* Effect.flip(apps.read(request))).code, "denied");
      assert.strictEqual(host.calls.length, count);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "shares a failed sign-in check without changing grants or revealing the replacement account",
  () =>
    Effect.gen(function* () {
      const host = googleHost();
      const { service, reader, connect } = yield* setup(host);
      const before = yield* connect;
      const [mail, calendar] = before.sources;
      const subscribed = yield* Deferred.make<void>();
      const feed = yield* reader.changes.pipe(
        Stream.tap(() => Deferred.succeed(subscribed, undefined)),
        Stream.take(2),
        Stream.runCollect,
        Effect.forkChild,
      );
      yield* Deferred.await(subscribed);
      host.profile = omar;
      yield* service.manage({ action: "check", kind: "mail" });
      const changed = yield* reader.access;
      assert.deepEqual(yield* Fiber.join(feed), [before, changed]);
      assert.deepEqual(changed.google?.checks, [{ key: mail!.key, denied: true }]);
      assert.strictEqual(changed.google?.version, before.google?.version);
      assert.deepEqual(changed.sources, before.sources);
      assert.isFalse(JSON.stringify(changed).includes(omar.email));
      host.calendarIssue = "denied";
      yield* service.manage({ action: "check", kind: "calendar" });
      assert.lengthOf((yield* reader.access).google!.checks!, 2);
      host.profile = maya;
      yield* service.manage({ action: "check", kind: "mail" });
      const remaining = (yield* reader.access).google!.checks!;
      assert.deepEqual(
        remaining.find((entry) => entry.key === calendar!.key),
        { key: calendar!.key, denied: true },
      );
      assert.deepEqual(
        remaining.find((entry) => entry.key === mail!.key),
        {
          key: mail!.key,
          denied: false,
          mail: { saveDraft: false, send: false },
        },
      );
      yield* service.manage({ action: "disconnect", key: calendar!.key });
      assert.lengthOf((yield* reader.access).google!.checks!, 1);
      const restarted = yield* GoogleBrief.makeWith(host.open);
      assert.deepEqual((yield* restarted.access).sources, [mail!]);
      assert.deepEqual((yield* restarted.access).checks, []);
    }).pipe(Effect.provide(layer)),
);

it.effect("propagates sign-in failures found during a brief and clears them after recovery", () =>
  Effect.gen(function* () {
    const host = googleHost();
    const { reader, apps, connect, input } = yield* setup(host);
    const before = yield* connect;
    const key = before.sources.find((source) => source.kind === "calendar")!.key;
    host.calendarIssue = "denied";
    yield* apps.read(input(before));
    const check = Effect.map(reader.access, (access) =>
      access.google?.checks?.find((item) => item.key === key),
    );
    assert.deepEqual(yield* check, { key, denied: true });
    host.calendarIssue = null;
    yield* apps.read(input(before));
    assert.deepEqual(yield* check, { key, denied: false });
  }).pipe(Effect.provide(layer)),
);

it.effect("does not turn host sign-in into permission for every bot", () =>
  Effect.gen(function* () {
    const host = googleHost();
    const { service, reader, input, apps } = yield* setup(host);
    const [mail] = yield* service.manage({ action: "check" });
    yield* service.manage({ action: "connect", keys: [mail!.found!.key] });
    const calls = host.calls.length;
    const scope = input(yield* reader.access);
    assert.strictEqual((yield* Effect.flip(apps.read(scope))).code, "denied");
    assert.strictEqual(host.calls.length, calls);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "shares only the selected account and preserves other grants when a bot loses access",
  () =>
    Effect.gen(function* () {
      const host = googleHost();
      const { service, reader, input, apps, connect } = yield* setup(host);
      const other = { ...bot, id: "12fd1903-abab-4360-84a5-abf91f14fed3" };
      const original = yield* connect;
      const scope = input(original);
      const [mail, calendar] = scope.sources;
      const from = (id: string, source: typeof mail) => ({ ...scope, id, sources: [source!] });
      const before = host.calls.length;
      assert.strictEqual((yield* Effect.flip(apps.read(from(other.id, mail)))).code, "denied");
      assert.strictEqual(host.calls.length, before);
      const grant = { ...other, version: original.google!.version };
      yield* service.manage({ action: "connect", keys: [mail!.key], grant });
      assert.deepEqual(
        (yield* reader.access).sources.find((item) => item.key === calendar!.key)?.botIds,
        [bot.id],
      );
      assert.strictEqual((yield* apps.read(from(other.id, mail))).entries.length, 1);
      assert.strictEqual((yield* Effect.flip(apps.read(from(other.id, calendar)))).code, "denied");
      assert.strictEqual(
        (yield* Effect.flip(service.manage({ action: "revoke", key: mail!.key, grant }))).code,
        "conflict",
      );
      yield* service.manage({
        action: "revoke",
        key: mail!.key,
        grant: { ...bot, version: (yield* service.access).version },
      });
      const calls = host.calls.length;
      assert.strictEqual((yield* Effect.flip(apps.read(from(bot.id, mail)))).code, "denied");
      const reply = yield* Effect.flip(
        apps.writeDraft({
          ...bot,
          source: mail!,
          entry: "t1",
          entryRevision: Date.parse(now),
          version: 0,
          change: { type: "keep", text: "Unapproved" },
        }),
      );
      assert.strictEqual(reply.code, "denied");
      assert.strictEqual(host.calls.length, calls);
      yield* apps.read(from(bot.id, calendar));
      yield* apps.read(from(other.id, mail));
      const restarted = yield* GoogleBrief.makeWith(host.open);
      const stored = (yield* restarted.access).sources;
      assert.deepEqual(stored.find((item) => item.key === mail!.key)?.botIds, [other.id]);
      assert.deepEqual(stored.find((item) => item.key === calendar!.key)?.botIds, [bot.id]);
    }).pipe(Effect.provide(layer)),
);

it.effect("keeps read access stable across unrelated changes and replaces it on regrant", () =>
  Effect.gen(function* () {
    const host = googleHost();
    const { service, connect, apps } = yield* setup(host);
    const { sources } = yield* connect;
    const gmail = sources.find((s) => s.kind === "mail")!;
    const calendar = sources.find((s) => s.kind === "calendar")!;
    const identity = (source: BriefAccess["sources"][number]) =>
      source.readGrants?.find((g) => g.id === bot.id)?.version;
    const first = identity(gmail);
    assert.isString(first);
    const other = { ...bot, id: "12fd1903-abab-4360-84a5-abf91f14fed3" };
    yield* service.manage({
      action: "connect",
      keys: [gmail.key],
      grant: { ...other, version: (yield* service.access).version },
    });
    const after = yield* service.access;
    assert.strictEqual(identity(after.sources.find((s) => s.key === gmail.key)!), first);
    yield* service.manage({
      action: "revoke",
      key: gmail.key,
      grant: { ...bot, version: after.version },
    });
    yield* service.manage({
      action: "connect",
      keys: [gmail.key],
      grant: { ...bot, version: (yield* service.access).version },
    });
    const restarted = yield* GoogleBrief.makeWith(host.open);
    const next = (yield* restarted.access).sources;
    const restored = identity(next.find((s) => s.key === gmail.key)!);
    assert.isString(restored);
    assert.notStrictEqual(restored, first);
    const open = (readGrant: string | null) =>
      apps.read({
        ...bot,
        sources: [{ key: gmail.key, revision: gmail.revision, readGrant }],
        timeZone: "UTC",
      });
    const before = host.calls.length;
    for (const grant of [first!, null]) {
      assert.strictEqual((yield* Effect.flip(open(grant))).code, "denied");
    }
    assert.strictEqual(host.calls.length, before);
    yield* open(restored!);
    assert.isAbove(host.calls.length, before);
    assert.strictEqual(identity(next.find((s) => s.key === calendar.key)!), identity(calendar));
  }).pipe(Effect.provide(layer)),
);

it.effect("rechecks a per-bot revocation before requesting another page", () =>
  Effect.gen(function* () {
    const host = googleHost();
    const { service, connect, apps, input } = yield* setup(host);
    const access = yield* connect;
    const key = access.sources.find((source) => source.kind === "mail")!.key;
    host.mail.unshift({ emails: [], next_page_token: "1" });
    host.onSearch = service
      .manage({ action: "revoke", key, grant: { ...bot, version: access.google!.version } })
      .pipe(Effect.ignore);
    host.calls.length = 0;
    assert.strictEqual((yield* Effect.flip(apps.read(input(access)))).code, "denied");
    assert.deepEqual(
      host.calls.map(([name]) => name),
      ["gmail.get_profile", "gmail.search_emails"],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("connects only the accounts a check found and remembers them without asking again", () =>
  Effect.gen(function* () {
    const host = googleHost();
    host.calendarIssue = "denied";
    const { service, reader, connect } = yield* setup(host);
    assert.deepEqual((yield* reader.access).sources, []);
    assert.strictEqual(host.opened, 0);
    const found = yield* service.manage({ action: "check" });
    assert.deepEqual(
      found.map((item) => [item.kind, item.found?.account, item.issue]),
      [
        ["mail", maya.email, null],
        ["calendar", undefined, "denied"],
      ],
    );
    assert.deepEqual((yield* reader.access).sources, []);
    host.profile = omar;
    const keys = [found[0]!.found!.key];
    const switched = yield* service.manage({ action: "connect", keys }).pipe(Effect.flip);
    assert.strictEqual(switched.code, "conflict");
    host.profile = { id: null, email: maya.email };
    assert.isNull((yield* service.manage({ action: "check" }))[0]?.found);
    host.profile = maya;
    const before = yield* reader.access;
    const access = yield* connect;
    // A morning review compares this version with its own report.
    assert.strictEqual(access.version, before.version);
    assert.notStrictEqual(access.google?.version, before.google?.version);
    assert.deepEqual(
      access.sources.map((item) => [item.kind, item.account, item.sample]),
      [["mail", maya.email, false]],
    );
    const opened = host.opened;
    const restarted = yield* GoogleBrief.makeWith(host.open);
    assert.deepEqual((yield* restarted.access).sources, access.sources);
    yield* restarted.manage({ action: "disconnect", key: access.sources[0]!.key });
    assert.deepEqual((yield* restarted.access).sources, []);
    assert.strictEqual(host.opened, opened);
    assert.deepEqual(
      new Set(host.calls.map(([tool]) => tool)),
      new Set(["gmail.get_profile", "google_calendar.get_profile"]),
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("asks to review a kept reply when its thread gets a newer Inbox message", () =>
  Effect.gen(function* () {
    const host = googleHost();
    host.calendarIssue = "denied";
    const { apps, connect, input } = yield* setup(host);
    const scope = input(yield* connect);
    host.mail = [
      { emails: [mail("m3", "t2", "2026-03-08T14:59:00Z")], next_page_token: "1" },
      { emails: [], next_page_token: "2" },
      {
        emails: [mail("m2", "t1", "1773064740000"), mail("m1", "t1", "2026-03-08 09:00:00+00:00")],
      },
    ];
    const first = yield* apps.read(scope);
    assert.strictEqual(first.coverage[0]?.state, "checked");
    assert.deepEqual(
      first.entries.map((item) => item.id),
      ["t2", "t1"],
    );
    // The panel only lists messages that have a decision.
    assert.deepEqual(
      first.decisions.map((item) => [item.entry, item.kind]),
      [
        ["t2", "reply"],
        ["t1", "reply"],
      ],
    );
    assert.strictEqual(first.entries[0]?.excerpt, "sam@example.invalid\nCan't open it");
    assert.deepInclude(host.calls.find(([tool]) => tool === "gmail.search_emails")![1], {
      label_ids: ["INBOX"],
      query: "-in:drafts after:1772895600 before:1772982001",
    });
    const entry = first.entries[1]!;
    const reply = {
      ...bot,
      source: scope.sources[0]!,
      entry: entry.id,
      entryRevision: entry.revision,
      version: 0,
      change: { type: "keep" as const, text: "On it" },
    };
    yield* apps.writeDraft(reply);
    assert.isFalse((yield* apps.read(scope)).drafts[0]?.review);
    host.mail = [{ emails: [mail("m4", "t1", "Mon, 09 Mar 2026 14:59:30 +0000")] }];
    const later = yield* apps.read(scope);
    assert.isTrue(later.drafts[0]?.review);
    assert.isUndefined(later.drafts[0]?.missing);
    const stale = yield* apps.writeDraft({ ...reply, version: 1 }).pipe(Effect.flip);
    assert.strictEqual(stale.code, "conflict");
    host.mail = [{ emails: [] }];
    assert.isTrue((yield* apps.read(scope)).drafts[0]?.missing);
  }).pipe(Effect.provide(layer)),
);

it.effect("discards a read when the account changes under it and never shares replies", () =>
  Effect.gen(function* () {
    const host = googleHost();
    const { apps, connect, input, service } = yield* setup(host);
    const scope = input(yield* connect);
    const [entry] = (yield* apps.read(scope)).entries;
    yield* apps.writeDraft({
      ...bot,
      source: scope.sources[0]!,
      entry: entry!.id,
      entryRevision: entry!.revision,
      version: 0,
      change: { type: "keep", text: "Private to Maya" },
    });
    host.onSearch = Effect.sync(() => void (host.profile = omar));
    host.events = [{ events: [event("Planning", "2026-03-08T21:00:00Z", "2026-03-08T22:00:00Z")] }];
    const agenda = yield* apps.read({ ...scope, sources: [scope.sources[1]!] });
    assert.deepEqual([agenda.entries, agenda.coverage[0]?.state], [[], "denied"]);
    host.profile = maya;
    const switched = yield* apps.read(scope);
    assert.deepEqual([switched.entries, switched.drafts], [[], []]);
    assert.deepEqual(
      switched.coverage.map((item) => item.state),
      ["denied", "denied"],
    );
    host.onSearch = Effect.void;
    const other = yield* apps.read(input(yield* connect));
    assert.strictEqual(other.entries.length, 2);
    assert.deepEqual(other.drafts, []);
    assert.strictEqual((yield* apps.read(scope).pipe(Effect.flip)).code, "denied");
    host.profile = maya;
    const again = input(yield* connect);
    assert.strictEqual((yield* apps.read(again)).drafts[0]?.text, "Private to Maya");
    host.onSearch = service
      .manage({ action: "disconnect", key: again.sources[0]!.key })
      .pipe(Effect.ignore);
    assert.strictEqual((yield* apps.read(again).pipe(Effect.flip)).code, "denied");
  }).pipe(Effect.provide(layer)),
);

it.effect.each(["mail", "calendar", "reply"] as const)(
  "stops before the next %s page if access is removed while a search is pending",
  (kind) =>
    Effect.gen(function* () {
      const host = googleHost();
      const { apps, input, connect, service } = yield* setup(host);
      const scope = input(yield* connect);
      const source = scope.sources[kind === "calendar" ? 1 : 0]!;
      const pages = kind === "calendar" ? host.events : host.mail;
      const empty = kind === "calendar" ? { events: [] } : { emails: [] };
      pages.unshift({ ...empty, next_page_token: "1" });
      host.calls.length = 0;
      host.onSearch = service.manage({ action: "disconnect", key: source.key }).pipe(Effect.ignore);
      const failed =
        kind === "reply"
          ? apps
              .writeDraft({
                ...bot,
                source,
                entry: "t1",
                entryRevision: Date.parse("2026-03-08T15:00:00Z"),
                version: 0,
                change: { type: "keep", text: "Never share" },
              })
              .pipe(Effect.isFailure)
          : apps.read({ ...scope, sources: [source] }).pipe(Effect.isFailure);
      assert.isTrue(yield* failed);
      const tool = kind === "calendar" ? "google_calendar.search_events" : "gmail.search_emails";
      assert.deepEqual(
        host.calls.map(([name]) => name),
        [kind === "calendar" ? "google_calendar.get_profile" : "gmail.get_profile", tool],
      );
    }).pipe(Effect.provide(layer)),
);

it.effect("does not follow a page token with a different signed-in account", () =>
  Effect.gen(function* () {
    const host = googleHost();
    const { apps, input, connect } = yield* setup(host);
    const scope = input(yield* connect);
    host.mail.unshift({ emails: [], next_page_token: "1" });
    host.onSearch = Effect.sync(() => void (host.profile = omar));
    const result = yield* apps.read({ ...scope, sources: [scope.sources[0]!] });
    assert.strictEqual(result.coverage[0]?.state, "denied");
    assert.deepEqual(result.entries, []);
    assert.strictEqual(host.calls.filter(([name]) => name === "gmail.search_emails").length, 1);
  }).pipe(Effect.provide(layer)),
);

it.effect("does not call a reply missing when the Inbox lookup runs out of pages", () =>
  Effect.gen(function* () {
    const host = googleHost();
    const { apps, connect, input } = yield* setup(host);
    const scope = input(yield* connect);
    const source = scope.sources[0]!;
    const inbox = { ...scope, sources: [source] };
    const entry = (yield* apps.read(inbox)).entries[0]!;
    yield* apps.writeDraft({
      ...bot,
      source,
      entry: entry.id,
      entryRevision: entry.revision,
      version: 0,
      change: { type: "keep", text: "Private reply" },
    });
    const original = host.mail;
    host.mail = Array.from({ length: 6 }, (_, n) => ({
      emails: [mail("new-" + n, "thread-" + n, "2026-03-08T15:00:00Z")],
      next_page_token: String(n + 1),
    }));
    const exhausted = yield* apps.read(inbox);
    assert.strictEqual(exhausted.coverage[0]?.state, "incomplete");
    assert.deepEqual(exhausted.drafts, []);
    host.mail = original;
    const restored = yield* apps.read(inbox);
    assert.strictEqual(restored.drafts[0]?.text, "Private reply");
    assert.isUndefined(restored.drafts[0]?.missing);
  }).pipe(Effect.provide(layer)),
);

it.effect.each([
  { kind: "mail", tool: "gmail.get_profile" },
  { kind: "calendar", tool: "google_calendar.get_profile" },
])("connect rechecks only the selected $kind profile", ({ kind, tool }) =>
  Effect.gen(function* () {
    const host = googleHost();
    const { service } = yield* setup(host);
    const result = yield* service.manage({ action: "check" });
    const key = result.find((account) => account.kind === kind)!.found!.key;
    host.calls.length = 0;
    yield* service.manage({ action: "connect", keys: [key] });
    assert.deepEqual(
      host.calls.map(([name]) => name),
      [tool],
    );
    assert.deepEqual(
      (yield* service.access).sources.map((source) => source.key),
      [key],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("a pending connect cannot undo a disconnect from a second client", () =>
  Effect.gen(function* () {
    const host = googleHost();
    const { service, connect } = yield* setup(host);
    const [mail, calendar] = (yield* connect).sources;
    const key = mail!.key;
    host.onProfile = service
      .manage({ action: "disconnect", key })
      .pipe(Effect.asVoid, Effect.orDie);
    const error = yield* service.manage({ action: "connect", keys: [key] }).pipe(Effect.flip);
    assert.strictEqual(error.code, "conflict");
    assert.deepEqual((yield* service.access).sources, [calendar!]);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "keeps Gmail draft and send consent independent through revocation and account changes",
  () =>
    Effect.gen(function* () {
      const host = googleHost();
      const { service, connect } = yield* setup(host);
      const original = yield* connect;
      const key = original.sources.find((s) => s.kind === "mail")!.key;
      const permissions = { saveDraft: true, send: false };
      const denied = yield* Effect.flip(
        service.manage({
          action: "connect",
          keys: [key],
          grant: { ...bot, version: original.google!.version, mail: permissions },
        }),
      );
      assert.strictEqual(denied.code, "conflict");
      const writable = yield* GoogleBrief.makeWith(
        host.open.pipe(
          Effect.map((read) =>
            Object.assign(read, {
              mail: {
                available: { saveDraft: true, send: true },
                perform: () => Effect.succeed("confirmed" as const),
              },
            }),
          ),
        ),
      );
      const current = Effect.map(writable.access, (state) =>
        state.sources.find((source) => source.kind === "mail"),
      );
      const mail = yield* writable.manage({ action: "check", kind: "mail" });
      assert.deepEqual(mail[0]!.found?.mail, { saveDraft: true, send: true });
      const other = { ...bot, id: "12fd1903-abab-4360-84a5-abf91f14fed3" };
      const grant = Effect.fn("test.grant")(function* (
        id: string,
        mail: { saveDraft: boolean; send: boolean },
      ) {
        yield* writable.manage({
          action: "connect",
          keys: [key],
          grant: { id, revision: 1, version: (yield* writable.access).version, mail },
        });
      });
      yield* grant(bot.id, permissions);
      yield* grant(other.id, { saveDraft: false, send: true });
      assert.deepEqual((yield* current)?.mail, [
        { id: bot.id, ...permissions },
        { id: other.id, saveDraft: false, send: true },
      ]);
      yield* writable.manage({
        action: "revoke",
        key,
        grant: { ...bot, version: (yield* writable.access).version },
      });
      assert.deepEqual((yield* current)?.mail, [{ id: other.id, saveDraft: false, send: true }]);
      const persisted = yield* GoogleBrief.makeWith(host.open);
      assert.deepEqual(
        (yield* persisted.access).sources.find((s) => s.key === key)?.mail,
        (yield* current)?.mail,
      );
      host.profile = omar;
      const [replacement] = yield* writable.manage({ action: "check", kind: "mail" });
      yield* writable.manage({ action: "connect", keys: [replacement!.found!.key] });
      assert.isUndefined((yield* current)?.mail);
      assert.deepEqual((yield* current)?.botIds, []);
    }).pipe(Effect.provide(layer)),
);

const delivery = Effect.fn("test.delivery")(function* () {
  const host = googleHost();
  const available = { saveDraft: true, send: true };
  const calls: GmailMessage[] = [];
  const state = { switchAfter: false };
  const service = yield* GoogleBrief.makeWith(
    host.open.pipe(
      Effect.map((read) =>
        Object.assign(read, {
          mail: {
            available,
            perform: (input: GmailMessage) =>
              Effect.sync(() => {
                calls.push(input);
                if (state.switchAfter) host.profile = omar;
                return "confirmed" as const;
              }),
          },
        }),
      ),
    ),
  );
  const [account] = yield* service.manage({ action: "check", kind: "mail" });
  const key = account!.found!.key;
  yield* service.manage({
    action: "connect",
    keys: [key],
    grant: { ...bot, version: "none", mail: { saveDraft: true, send: false } },
  });
  const envelope = {
    key,
    version: (yield* service.access).version,
    from: maya.email,
    to: omar.email,
    subject: "Cue update",
    operation: "saveDraft" as const,
  };
  const request = { bot, envelope, text: "A new version is ready." };
  let claimed = false;
  const claim = Effect.gen(function* () {
    if (claimed) return yield* new BotError({ code: "conflict", message: "Already confirmed" });
    claimed = true;
  });
  return { request, claim, calls, state, host, available, service };
});
it.effect("rechecks the same account, operation, bot and grant before claiming a delivery", () =>
  Effect.gen(function* () {
    const { request, claim, calls, host, service, available } = yield* delivery();
    const { envelope } = request;
    const submit = service.dispatch(request, claim);
    const opened = host.opened;
    for (const change of [
      { key: "other" },
      { from: omar.email },
      { operation: "send" as const },
      { version: "none" },
    ])
      yield* Effect.flip(
        service.dispatch({ ...request, envelope: { ...envelope, ...change } }, claim),
      );
    yield* Effect.flip(
      service.dispatch({ ...request, bot: { ...bot, id: "someone-else" } }, claim),
    );
    assert.strictEqual(host.opened, opened);
    host.profile = omar;
    yield* Effect.flip(submit);
    host.profile = maya;
    available.saveDraft = false;
    yield* Effect.flip(submit);
    available.saveDraft = true;
    assert.isEmpty(calls);
    assert.strictEqual(yield* submit, "confirmed");
    yield* Effect.flip(submit);
    const { key: _key, version: _version, ...message } = envelope;
    assert.deepEqual(calls, [{ ...message, text: request.text }]);
  }).pipe(Effect.provide(layer)),
);
it.effect("honors revocation during profile lookup and never claims or dispatches", () =>
  Effect.gen(function* () {
    const { request, host, service, calls } = yield* delivery();
    const { key, version } = request.envelope;
    host.onProfile = service
      .manage({ action: "revoke", key, grant: { ...bot, version } })
      .pipe(Effect.asVoid, Effect.orDie);
    const claim = Effect.die("unexpected claim");
    yield* Effect.flip(service.dispatch(request, claim));
    assert.isEmpty(calls);
  }).pipe(Effect.provide(layer)),
);
it.effect(
  "loses confirmation without resending when the active account changes during a call",
  () =>
    Effect.gen(function* () {
      const { request, claim, calls, state, service, host } = yield* delivery();
      state.switchAfter = true;
      assert.strictEqual(yield* service.dispatch(request, claim), "unknown");
      host.profile = maya;
      yield* Effect.flip(service.dispatch(request, claim));
      assert.lengthOf(calls, 1);
    }).pipe(Effect.provide(layer)),
);

const inboxDraft = Effect.fn("test.inboxDraft")(function* () {
  yield* clock;
  const setup = yield* delivery();
  const { service, request } = setup;
  const open = BriefApps.make(makeReader(Effect.succeed(null)), service);
  const apps = yield* open;
  const ref = {
    ...bot,
    source: { key: request.envelope.key, revision: 1 },
    entry: "t1",
    entryRevision: Date.parse(now),
  };
  const change = { type: "reviewMail" as const, text: request.text, envelope: request.envelope };
  const proposal = { ...ref, change, version: 0 };
  const read = {
    ...bot,
    sources: [ref.source],
    timeZone: "UTC",
    previewGoogleVersion: request.envelope.version,
  };
  return { ...setup, apps, open, proposal, read };
});
it.effect(
  "keeps a reviewed inbox reply private and invalidates a stale review on edit or discard",
  () =>
    Effect.gen(function* () {
      const { apps, proposal, open, read, calls } = yield* inboxDraft();
      const { envelope, text } = proposal.change;
      const saved = yield* apps.writeDraft(proposal);
      assert.deepEqual(saved?.mail, { envelope, state: "review", botRevision: bot.revision });
      const other = yield* open;
      assert.deepEqual((yield* other.read(read)).drafts, [saved!]);
      yield* Effect.flip(other.writeDraft(proposal));
      const revised = yield* other.writeDraft({
        ...proposal,
        version: saved!.version,
        change: { type: "keep", text: "An updated reply." },
      });
      assert.isUndefined(revised!.mail);
      yield* Effect.flip(apps.writeDraft({ ...proposal, version: saved!.version }));
      const next = yield* apps.writeDraft({
        ...proposal,
        version: revised!.version,
        change: { ...proposal.change, text: text + " Thanks." },
      });
      assert.isAbove(next!.version, revised!.version);
      yield* other.writeDraft({ ...proposal, version: next!.version, change: { type: "discard" } });
      assert.deepEqual((yield* apps.read(read)).drafts, []);
      assert.deepEqual(calls, []);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "rejects a mail review without the exact source, grant, account, message and enabled action",
  () =>
    Effect.gen(function* () {
      const { apps, proposal, read, host, calls } = yield* inboxDraft();
      const { envelope } = proposal.change;
      for (const change of [
        { source: { key: "manual", revision: 1 } },
        { entry: "another" },
        { entryRevision: 1 },
        ...[
          { key: "another" },
          { from: omar.email },
          { version: "outdated" },
          { operation: "send" as const },
        ].map((item) => ({ change: { ...proposal.change, envelope: { ...envelope, ...item } } })),
      ])
        yield* Effect.flip(apps.writeDraft({ ...proposal, ...change }));
      host.mail = [{ emails: [] }];
      yield* Effect.flip(apps.writeDraft(proposal));
      assert.deepEqual((yield* apps.read(read)).drafts, []);
      assert.deepEqual(calls, []);
    }).pipe(Effect.provide(layer)),
);

it.effect.each(["confirmed", "unknown"] as const)(
  "consumes one exact inbox approval and retains its %s receipt across restarts",
  (status) =>
    Effect.gen(function* () {
      const { apps, open, proposal, read, state, host, calls } = yield* inboxDraft();
      state.switchAfter = status === "unknown";
      const saved = yield* apps.writeDraft(proposal);
      const version = saved!.version;
      const command = {
        ...proposal,
        version,
        change: { ...proposal.change, type: "confirmMail" as const },
      };
      const { envelope, text } = command.change;
      const other = yield* open;
      for (const change of [
        { text: text + "unreviewed" },
        ...[
          { to: "other@example.invalid" },
          { subject: "New subject" },
          { operation: "send" as const },
        ].map((fields) => ({ envelope: { ...envelope, ...fields } })),
      ])
        yield* Effect.flip(
          other.writeDraft({ ...command, change: { ...command.change, ...change } }),
        );
      yield* Effect.flip(other.writeDraft({ ...command, revision: bot.revision + 1 }));
      assert.isEmpty(calls);
      const outcomes = yield* Effect.forEach(
        [apps, other],
        (instance) => Effect.result(instance.writeDraft(command)),
        { concurrency: 2 },
      );
      assert.lengthOf(
        outcomes.filter((outcome) => outcome._tag === "Success"),
        1,
      );
      assert.lengthOf(calls, 1);
      const { key: _key, version: _version, ...message } = envelope;
      assert.deepEqual(calls[0], { ...message, text });
      host.profile = maya;
      const restarted = yield* open;
      const receipt = (yield* restarted.read(read)).drafts[0]!;
      assert.strictEqual(receipt.mail?.state, status);
      for (const change of [
        command.change,
        proposal.change,
        { type: "keep" as const, text: "Stale" },
        { type: "discard" as const },
      ])
        yield* Effect.flip(restarted.writeDraft({ ...command, change }));
      assert.deepEqual((yield* restarted.read(read)).drafts, [receipt]);
      yield* restarted.writeDraft({ ...command, change: { type: "dismissMail", state: status } });
      assert.deepEqual((yield* restarted.read(read)).drafts, []);
      yield* Effect.flip(apps.writeDraft(command));
      assert.lengthOf(calls, 1);
    }).pipe(Effect.provide(layer)),
);
it.effect("rechecks the latest inbox message during approval and rejects a late edit", () =>
  Effect.gen(function* () {
    const { apps, proposal, open, host, calls } = yield* inboxDraft();
    const saved = yield* apps.writeDraft(proposal);
    const command = {
      ...proposal,
      version: saved!.version,
      change: { ...proposal.change, type: "confirmMail" as const },
    };
    const original = host.mail;
    host.onProfile = Effect.sync(() => {
      host.mail = [{ emails: [mail("m2", "t1", "2026-03-08T15:01:00Z")] }];
    });
    yield* Effect.flip(apps.writeDraft(command));
    host.onProfile = Effect.void;
    host.mail = original;
    const other = yield* open;
    host.onSearch = Effect.gen(function* () {
      host.onSearch = Effect.void;
      yield* other.writeDraft({ ...command, change: { type: "discard" } });
    }).pipe(Effect.orDie);
    yield* Effect.flip(apps.writeDraft(command));
    assert.isEmpty(calls);
  }).pipe(Effect.provide(layer)),
);

it.effect("keeps an uncertain receipt when the final write fails after Gmail acted", () =>
  Effect.gen(function* () {
    const { apps, proposal, read, calls } = yield* inboxDraft();
    const saved = yield* apps.writeDraft(proposal);
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TRIGGER fail_receipt BEFORE UPDATE ON bot_private_drafts
      WHEN json_extract(NEW.mail_review, '$.state') = 'confirmed'
      BEGIN SELECT RAISE(FAIL, 'receipt unavailable'); END`;
    const command = {
      ...proposal,
      version: saved!.version,
      change: { ...proposal.change, type: "confirmMail" as const },
    };
    const receipt = yield* apps.writeDraft(command);
    assert.strictEqual(receipt?.mail?.state, "unknown");
    assert.deepEqual((yield* apps.read(read)).drafts, [receipt!]);
    yield* Effect.flip(apps.writeDraft(command));
    assert.lengthOf(calls, 1);
  }).pipe(Effect.provide(layer)),
);
