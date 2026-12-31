import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import { BotError, ProjectId, type WeekdayPlan } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ServerSecretStore } from "../auth/ServerSecretStore.ts";
import { BotService } from "./BotService.ts";
import * as GoogleBrief from "./GoogleBrief.ts";
import { clock, event, googleHost, now, omar } from "./googleFixture.ts";
import * as Sources from "./WeekdaySources.ts";
import { plan } from "./weekday.testkit.ts";

const layer = Layer.mergeAll(
  NodeCrypto.layer,
  Layer.mock(BotService)({ requireRevision: () => Effect.undefined }),
  Layer.mock(ServerSecretStore)({
    get: () => Effect.succeedNone,
    set: () => Effect.void,
  }),
);
const denied = new BotError({ code: "denied", message: "Access changed" });
const cue = ProjectId.make("cue");
const setup = Effect.fn("test.weekdaySources")(function* () {
  yield* clock;
  const host = googleHost();
  host.events = [{ events: [event("Meeting", "2026-03-08T16:00:00Z", "2026-03-08T17:00:00Z")] }];
  const google = yield* GoogleBrief.makeWith(host.open);
  const keys = (yield* google.manage({ action: "check" })).flatMap((row) =>
    row.found ? [row.found.key] : [],
  );
  const grant = Effect.gen(function* () {
    yield* google.manage({
      action: "connect",
      keys,
      grant: { id: plan.id, revision: plan.revision, version: (yield* google.access).version },
    });
  });
  yield* grant;
  host.calls.length = 0;
  const sources = (yield* google.access).sources.map(({ key, revision, kind, readGrants }) => ({
    key,
    revision,
    kind,
    grant: readGrants![0]!.version,
  }));
  const schedule: WeekdayPlan = { ...plan, sources, projectIds: [cue] };
  const reader = yield* Sources.make({
    google,
    authority: {
      scope: (_, id) =>
        id === cue
          ? Effect.succeed({ workspaceRoot: "/private", projectTitle: "Cue" })
          : Effect.fail(denied),
    },
    brief: {
      scoped: (ids, authorize) =>
        Effect.gen(function* () {
          yield* authorize;
          assert.deepEqual(ids, [cue]);
          return { observedAt: now, items: [], total: 3, working: 1, unavailable: [] };
        }),
    },
  });
  return { host, schedule, reader, google, grant };
});

it.effect("returns only counts and next meeting time from the selected day and inbox", () =>
  Effect.gen(function* () {
    const { host, schedule, reader } = yield* setup();
    yield* reader.verify(schedule);
    assert.isEmpty(host.calls);
    const report = yield* reader.read(schedule, Effect.void);
    assert.deepEqual(report, {
      state: "ready",
      mail: 1,
      calendar: { total: 1, next: "2026-03-08T16:00:00.000Z" },
      projects: { total: 3, working: 1 },
    });
    assert.deepEqual(
      host.calls
        .map(([name]) => name)
        .filter((n) => !n.endsWith("get_profile"))
        .sort(),
      ["gmail.search_emails", "google_calendar.search_events"],
    );
    host.calls.length = 0;
    const projects = yield* reader.read({ ...schedule, sources: [] }, Effect.void);
    assert.deepEqual(projects, { state: "ready", projects: { total: 3, working: 1 } });
    assert.isEmpty(host.calls);
  }).pipe(Effect.provide(layer)),
);

it.effect("rejects changed scopes and duplicate selections before opening Google", () =>
  Effect.gen(function* () {
    const { host, schedule, reader } = yield* setup();
    const [source] = schedule.sources;
    for (const selection of [
      { sources: [], projectIds: [] },
      { sources: [source!, source!] },
      { projectIds: [cue, cue] },
      { projectIds: [ProjectId.make("hidden")] },
      { sources: [{ ...source!, revision: 2 }] },
      { id: "847f6506-fafa-40d0-9685-b6ecb2a28608" },
      { timeZone: "missing/zone" },
    ]) {
      yield* reader.read({ ...schedule, ...selection }, Effect.void).pipe(Effect.flip);
    }
    assert.isEmpty(host.calls);
  }).pipe(Effect.provide(layer)),
);

it.effect("does not count an unavailable calendar as an empty day", () =>
  Effect.gen(function* () {
    const { host, schedule, reader } = yield* setup();
    host.calendarIssue = "offline";
    const report = yield* reader.read({ ...schedule, projectIds: [] }, Effect.void);
    assert.deepEqual(report, { state: "partial", mail: 1 });
    const calendar = schedule.sources.filter((s) => s.kind === "calendar");
    assert.deepEqual(
      yield* reader.read({ ...schedule, projectIds: [], sources: calendar }, Effect.void),
      { state: "failed" },
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("blocks the original routine after a revoke and regrant during a page", () =>
  Effect.gen(function* () {
    const { host, schedule, reader, google, grant } = yield* setup();
    const key = schedule.sources[0]!.key;
    host.onSearch = Effect.gen(function* () {
      yield* google.manage({
        action: "revoke",
        key,
        grant: { id: plan.id, revision: 1, version: (yield* google.access).version },
      });
      yield* grant;
    }).pipe(Effect.orDie);
    assert.strictEqual(
      (yield* reader.read(schedule, Effect.void).pipe(Effect.flip)).code,
      "denied",
    );
    const calls = host.calls.length;
    assert.strictEqual((yield* reader.verify(schedule).pipe(Effect.flip)).code, "denied");
    assert.strictEqual(host.calls.length, calls);
  }).pipe(Effect.provide(layer)),
);

it.effect("ignores data returned after a pause or an account switch", () =>
  Effect.gen(function* () {
    const { host, schedule, reader } = yield* setup();
    let active = true;
    const current = Effect.suspend(() => (active ? Effect.void : Effect.fail(denied)));
    host.onSearch = Effect.sync(() => {
      active = false;
    });
    assert.strictEqual((yield* reader.read(schedule, current).pipe(Effect.flip)).code, "denied");
    host.onSearch = Effect.sync(() => {
      host.profile = omar;
    });
    assert.strictEqual(
      (yield* reader.read(schedule, Effect.void).pipe(Effect.flip)).code,
      "denied",
    );
  }).pipe(Effect.provide(layer)),
);
