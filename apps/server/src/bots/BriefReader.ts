import {
  BotError,
  ProjectId,
  IsoDateTime,
  PositiveInt,
  BriefSource,
  BriefEntry,
  type BriefAccess,
  BriefSourceRef,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Digest from "effect/crypto/Digest";
import * as Hex from "effect/encoding/Hex";
import { ServerConfig } from "../config.ts";

export type BriefReadIssue = "offline" | "limited" | "denied" | "incomplete";
export type BriefPage = {
  entries: ReadonlyArray<BriefEntry>;
  next: number | null;
};
// Routing belongs to the trusted queue, never to fields parsed from an email body.
const SupportRoute = Schema.Struct({
  entry: BriefSourceRef.fields.key,
  revision: PositiveInt,
  projectId: ProjectId,
  branch: Schema.String,
  baseSha: Schema.String,
  check: Schema.String,
  trusted: Schema.Boolean,
  deadline: Schema.optionalKey(IsoDateTime),
});
export type SupportRoute = typeof SupportRoute.Type;
export type BriefRef = { entry: string; revision?: number };
export type BriefReader = {
  routes?: (source: BriefSourceRef) => Effect.Effect<readonly SupportRoute[], BriefReadIssue>;
  access: Effect.Effect<BriefAccess, BotError>;
  changes: Stream.Stream<BriefAccess, BotError>;
  page: (input: {
    source: BriefSourceRef;
    since: string;
    until: string;
    offset: number;
    timeZone?: string;
  }) => Effect.Effect<BriefPage, BriefReadIssue>;
  /** Omits entries the source no longer has. */
  current: (
    source: BriefSourceRef,
    entries: readonly BriefRef[],
  ) => Effect.Effect<readonly BriefEntry[], BriefReadIssue>;
  /** Reads in one scope share a connection. It opens on the first read that needs it. */
  session?: (
    authorize: Effect.Effect<void, BotError>,
  ) => Effect.Effect<BriefSession, never, Scope.Scope>;
};
export type BriefSession = Pick<BriefReader, "page" | "current">;
export const openSession = (reader: BriefReader, authorize: Effect.Effect<void, BotError>) =>
  reader.session?.(authorize) ?? Effect.succeed(reader);

const emptyAccess: BriefAccess = { version: "none", sources: [], unavailable: false };
const feed = Schema.Struct({
  source: BriefSource,
  issue: Schema.optionalKey(Schema.Literals(["offline", "limited", "denied"])),
  entries: Schema.Array(BriefEntry).check(Schema.isMaxLength(200)),
  routes: Schema.optionalKey(Schema.Array(SupportRoute).check(Schema.isMaxLength(200))),
});
export const TestMailbox = Schema.Struct({
  feeds: Schema.Array(feed).check(Schema.isMaxLength(8)),
});
export type TestMailbox = typeof TestMailbox.Type;
const decode = Schema.decodeEffect(Schema.fromJsonString(TestMailbox));
// A local timestamp would otherwise change meaning when the host and the user are in different zones.
export function isInstant(value: string) {
  return (
    /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    // Date.parse normalizes impossible days such as April 31.
    DateTime.formatIsoDate(DateTime.makeUnsafe(value.slice(0, 10))) === value.slice(0, 10)
  );
}

function validTimes(item: BriefEntry, kind: BriefSource["kind"]) {
  if (!isInstant(item.at) || (item.due !== undefined && !isInstant(item.due))) return false;
  if (kind === "calendar")
    return !!item.end && isInstant(item.end) && Date.parse(item.end) > Date.parse(item.at);
  const meeting = item.meeting;
  return !meeting || [meeting.start, meeting.end, meeting.alternative].every(isInstant);
}

const keyOf = (entry: BriefEntry) => entry.id;
export const newest = (entries: readonly BriefEntry[]) => {
  const records = new Map<string, BriefEntry>();
  for (const entry of entries) {
    const old = records.get(keyOf(entry));
    if (!old || entry.revision > old.revision) records.set(keyOf(entry), entry);
  }
  return [...records.values()].filter((entry) => !entry.cancelled);
};

export const makeReader = (
  load: Effect.Effect<{ version: string; data: TestMailbox } | null, BotError>,
  updates: Stream.Stream<unknown, BotError> = Stream.empty,
): BriefReader => {
  const access = load.pipe(
    Effect.map((value) =>
      value
        ? {
            version: value.version,
            sources: value.data.feeds.map((record) => record.source),
            unavailable: false,
          }
        : emptyAccess,
    ),
    Effect.orElseSucceed(() => ({ ...emptyAccess, unavailable: true })),
  );
  const find = Effect.fn("BriefReader.find")(function* (ref: BriefSourceRef) {
    const value = yield* load.pipe(Effect.mapError(() => "offline" as const));
    const selected = value?.data.feeds.find(
      ({ source }) => source.key === ref.key && source.revision === ref.revision,
    );
    if (!selected || selected.issue === "denied") return yield* Effect.fail("denied" as const);
    if (selected.issue) return yield* Effect.fail(selected.issue);
    const items = newest(selected.entries.filter((item) => item.source === ref.key));
    if (items.some((item) => !validTimes(item, selected.source.kind)))
      return yield* Effect.fail("incomplete" as const);
    return {
      source: selected.source,
      routes:
        selected.source.kind === "mail" && selected.source.sample ? (selected.routes ?? []) : [],
      items,
    };
  });
  return {
    access,
    changes: Stream.concat(Stream.fromEffect(access), updates.pipe(Stream.mapEffect(() => access))),
    routes: Effect.fn("BriefReader.routes")(function* (ref) {
      return (yield* find(ref)).routes;
    }),
    current: Effect.fn("BriefReader.current")(function* (ref, entries) {
      const wanted = new Set(entries.map((item) => item.entry));
      return (yield* find(ref)).items.filter((item) => wanted.has(item.id));
    }),
    page: Effect.fn("BriefReader.page")(function* ({ source, since, until, offset }) {
      const { source: scope, items } = yield* find(source);
      const entries = items
        .filter((item) =>
          scope.kind === "mail"
            ? Date.parse(item.at) > Date.parse(since) && Date.parse(item.at) <= Date.parse(until)
            : item.end !== undefined &&
              Date.parse(item.at) < Date.parse(until) &&
              Date.parse(item.end) > Date.parse(since),
        )
        .sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id));
      const end = offset + 10;
      return { entries: entries.slice(offset, end), next: end < entries.length ? end : null };
    }),
  };
};

// Only an isolated dev host may supply fictional sources. Normal installs expose selected text.
export const reader = Effect.gen(function* () {
  const config = yield* ServerConfig;
  if (!config.devUrl) return makeReader(Effect.succeed(null));
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const digest = yield* Digest.Digest;
  const name = "brief-fixture.json";
  const file = path.join(config.stateDir, name);
  const unavailable = () =>
    new BotError({ code: "offline", message: "Check read-only sources on this host." });
  const load = Effect.gen(function* () {
    if (!(yield* fs.exists(file))) return null;
    const info = yield* fs.stat(file);
    if (info.type !== "File" || Number(info.size) > 262144) return yield* unavailable();
    const bytes = yield* fs.readFile(file);
    const data = yield* decode(new TextDecoder().decode(bytes));
    if (
      data.feeds.some((record) => !record.source.sample || record.source.key === "manual") ||
      new Set(data.feeds.map((record) => record.source.key)).size !== data.feeds.length
    )
      return yield* unavailable();
    return { version: Hex.encode(yield* digest.digest(Digest.sha256, bytes)), data };
  }).pipe(Effect.mapError(unavailable));
  const updates = fs.watch(config.stateDir).pipe(
    Stream.filter((event) => path.basename(event.path) === name),
    Stream.mapError(unavailable),
  );
  return makeReader(load, updates);
});

const maxEntries = 50;
export const readPages = Effect.fn("BriefReader.readPages")(function* (
  reader: Pick<BriefReader, "page">,
  source: BriefSource,
  since: string,
  until: string,
  authorize: Effect.Effect<void, BotError> = Effect.void,
  timeZone?: string,
) {
  const records: BriefEntry[] = [];
  let state: BriefReadIssue | "checked" | "truncated" = "checked";
  let offset: number | null = 0;
  while (offset !== null) {
    yield* authorize;
    const reply = yield* Effect.result(
      reader.page({ source, since, until, offset, ...(timeZone ? { timeZone } : {}) }),
    );
    if (reply._tag === "Failure") {
      records.length = 0;
      state = reply.failure;
      break;
    }
    const page: BriefPage = reply.success;
    if (
      page.entries.some((item) => item.source !== source.key) ||
      (page.next !== null && (page.next <= offset || page.entries.length === 0))
    ) {
      records.length = 0;
      state = "denied";
      break;
    }
    const available = maxEntries - records.length;
    records.push(...page.entries.slice(0, available));
    if (page.entries.length > available || (page.next !== null && records.length >= maxEntries)) {
      state = "truncated";
      break;
    }
    offset = page.next;
  }
  return { entries: newest(records), state };
});
