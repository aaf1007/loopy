import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import type { BriefSource } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Digest from "effect/crypto/Digest";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as Bots from "./BotService.ts";
import * as BriefApps from "./BriefApps.ts";
import { makeReader } from "./BriefReader.ts";
import { makeSession } from "./GoogleReader.ts";
import { clock, event, googleHost, mail, now } from "./googleFixture.ts";

const layer = Layer.mergeAll(
  Sqlite.layerMemory,
  NodeCrypto.layer,
  Layer.mock(Bots.BotService)({ requireRevision: () => Effect.undefined }),
);
const read = Effect.fn("test.read")(function* (
  host: ReturnType<typeof googleHost>,
  kind: BriefSource["kind"],
) {
  yield* clock;
  const digest = yield* Digest.Digest;
  const { identify } = yield* makeSession(host.open, () => Effect.fail("denied"));
  const id = "0b9e22a7-47f1-4351-b4e2-674b527ea0ca";
  const source = {
    ...(yield* identify(kind)),
    revision: 1,
    label: kind,
    sample: false,
    botIds: [id],
  };
  const apps = yield* BriefApps.make({
    ...makeReader(Effect.succeed(null)),
    access: Effect.succeed({ sources: [source], version: "one", unavailable: false }),
    session: () =>
      makeSession(host.open, () => Effect.succeed(source)).pipe(
        Effect.provideService(Digest.Digest, digest),
      ),
  });
  return yield* apps.read({
    id,
    revision: 1,
    sources: [source],
    timeZone: "America/Los_Angeles",
  });
}, Effect.scoped);

it.effect(
  "places all-day events on the user's day and leaves out what is not on their agenda",
  () =>
    Effect.gen(function* () {
      const host = googleHost();
      const allDay = (id: string, start_date: string, end_date: string, extra = {}) =>
        event(id, `${start_date}T00:00:00Z`, `${end_date}T00:00:00Z`, {
          start_date,
          end_date,
          ...extra,
        });
      host.events = [
        { events: [], next_page_token: "1" },
        {
          events: [
            allDay("Holiday", "2026-03-08", "2026-03-09", { transparency: "transparent" }),
            allDay("Tomorrow", "2026-03-09", "2026-03-10"),
            allDay("Yesterday", "2026-03-07", "2026-03-08"),
          ],
          next_page_token: "2",
        },
        {
          events: [
            event("Planning", "2026-03-08T14:00:00-07:00", "2026-03-08T15:00:00-07:00"),
            event("Review", "2026-03-08T21:30:00Z", "2026-03-08T22:30:00Z", { location: "Room 4" }),
            event("Declined", "2026-03-08T21:30:00Z", "2026-03-08T22:30:00Z", {
              my_response_status: "declined",
            }),
            event("Cancelled", "2026-03-08T21:30:00Z", "2026-03-08T22:30:00Z", {
              status: "cancelled",
            }),
          ],
        },
      ];
      const result = yield* read(host, "calendar");
      assert.strictEqual(result.coverage[0]?.state, "checked");
      assert.deepEqual(
        result.entries.map((item) => [item.title, item.at, item.end]),
        [
          ["Holiday", "2026-03-08T08:00:00.000Z", "2026-03-09T07:00:00.000Z"],
          ["Planning", "2026-03-08T21:00:00.000Z", "2026-03-08T22:00:00.000Z"],
          ["Review", "2026-03-08T21:30:00.000Z", "2026-03-08T22:30:00.000Z"],
        ],
      );
      assert.deepEqual(
        result.decisions.map((item) => item.kind),
        ["meeting", "overlap"],
      );
      assert.deepInclude(
        host.calls.find(([tool]) => tool === "google_calendar.search_events")![1],
        {
          calendar_id: "primary",
          time_min: "2026-03-08T08:00:00.000Z",
          time_max: "2026-03-09T07:00:00.000Z",
          timezone_str: "America/Los_Angeles",
        },
      );
    }).pipe(Effect.provide(layer)),
);

it.effect.each([
  ["a time without a zone", "incomplete", { emails: [mail("m", "t", "2026-03-08T09:00:00")] }],
  ["no time", "incomplete", { emails: [mail("m", "t", now, { email_ts: null })] }],
  ["a draft", "incomplete", { emails: [mail("m", "t", now, { labels: ["INBOX", "DRAFT"] })] }],
  ["another folder", "incomplete", { emails: [mail("m", "t", now, { labels: ["SENT"] })] }],
  ["an unknown shape", "incomplete", { messages: [] }],
  [
    "more than the limit",
    "truncated",
    {
      emails: Array.from({ length: 50 }, (_, index) => mail(`m${index}`, `t${index}`, now)),
      next_page_token: "1",
    },
  ],
] as const)("reports %s instead of a complete read", ([, state, page]) =>
  Effect.gen(function* () {
    const host = googleHost();
    host.mail = [page];
    const result = yield* read(host, "mail");
    assert.strictEqual(result.coverage[0]?.state, state);
    assert.isNull(result.coverage[0]?.lastSuccess);
    assert.strictEqual(result.entries.length, state === "truncated" ? 50 : 0);
  }).pipe(Effect.provide(layer)),
);
