import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { T3_HOME } from "../e2e.config.ts";
export const prepareBriefSources = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = (yield* Path.Path).join(T3_HOME, "userdata/brief-fixture.json");
  const now = yield* DateTime.now;
  const shift = ((DateTime.toPartsUtc(now).hour - 9 + 36) % 24) - 12;
  const timeZone = shift === 0 ? "UTC" : "Etc/GMT" + (shift > 0 ? "+" : "") + shift;
  const local = DateTime.setZoneNamedUnsafe(now, timeZone);
  const at = (hour: number, minute = 0) =>
    DateTime.formatIso(DateTime.setParts(local, { hour, minute, second: 0, millisecond: 0 }));
  const identity = { sample: true, revision: 1, account: "hello@example.invalid" };
  const proposal = {
    id: "maya",
    source: "support",
    revision: 1,
    at: at(8),
    title: "Proposal from Maya",
    excerpt: "Are you free at 2:30 PM?",
    meeting: { start: at(14, 30), end: at(15), alternative: at(15, 30) },
  };
  const planning = {
    id: "plan",
    source: "calendar",
    revision: 1,
    at: at(14),
    end: at(15),
    title: "Planning",
    excerpt: "Team sync",
  };
  const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
  const write = Effect.fn("scenario.writeBriefFixtures")(function* (
    revision: number,
    calendar: "busy" | "free" = "free",
  ) {
    const text = yield* encode({
      feeds: [
        {
          source: { ...identity, key: "support", kind: "mail", label: "Customer support" },
          entries: [{ ...proposal, revision }],
        },
        {
          source: { ...identity, key: "calendar", kind: "calendar", label: "Team calendar" },
          entries:
            calendar === "busy"
              ? [
                  planning,
                  { ...planning, id: "moved", title: "New meeting", at: at(15, 15), end: at(16) },
                ]
              : [planning],
        },
      ],
    });
    yield* fs.writeFileString(path, text);
  });
  yield* write(1);
  return { timeZone, write, cleanup: fs.remove(path, { force: true }) };
});
