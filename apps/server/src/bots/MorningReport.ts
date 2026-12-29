import { decisionsForDay, withBriefTimes } from "./briefDecisions.ts";
import {
  type BriefCoverage,
  type BriefEntry,
  type BriefSource,
  type MorningReview,
  type MorningItem,
  type MorningReport,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type { BriefReader, SupportRoute } from "./BriefReader.ts";
import { isInstant, newest, readPages } from "./BriefReader.ts";
import { denied } from "./checkout/FixAuthority.ts";

const sameSource = (a: BriefSource, b: BriefSource) =>
  a.key === b.key &&
  a.kind === b.kind &&
  a.revision === b.revision &&
  a.account === b.account &&
  a.label === b.label &&
  a.sample === b.sample;
export function chooseReports(
  plan: MorningReview,
  mail: readonly BriefEntry[],
  routes: readonly SupportRoute[],
  limited: boolean,
) {
  const items: MorningItem[] = newest(mail)
    .filter((record) => record.source === plan.source.key)
    .map((message) => {
      const matching = routes.filter(
        (route) => route.entry === message.id && route.revision === message.revision,
      );
      const route = matching.length === 1 ? matching[0] : undefined;
      const eligible =
        !limited &&
        !!route?.trusted &&
        (route.deadline === undefined || isInstant(route.deadline)) &&
        route.projectId === plan.projectId &&
        route.baseSha === plan.baseSha &&
        route.branch === "main" &&
        route.check === "guest-shipping";
      return {
        entry: message.id,
        entryRevision: message.revision,
        title: message.title,
        at: message.at,
        due: eligible ? (route?.deadline ?? null) : null,
        eligible,
      };
    });
  return items.sort(
    (a, b) =>
      Number(b.eligible) - Number(a.eligible) ||
      (a.due ? Date.parse(a.due) : Infinity) - (b.due ? Date.parse(b.due) : Infinity) ||
      Date.parse(a.at) - Date.parse(b.at) ||
      a.entry.localeCompare(b.entry),
  );
}

export const reviewSources = Effect.fn("MorningReport.reviewSources")(function* (
  reader: BriefReader,
  inputs: readonly BriefSource[],
) {
  const access = yield* reader.access;
  if (
    access.unavailable ||
    !inputs.every((ref) => access.sources.some((source) => sameSource(source, ref)))
  )
    return yield* denied();
  return access.version;
});

export const readMorning = Effect.fn("MorningReport.read")(function* (
  reader: BriefReader,
  plan: MorningReview,
  at: DateTime.Utc,
  authorize: Effect.Effect<void, ReturnType<typeof denied>>,
): Effect.fn.Return<MorningReport, ReturnType<typeof denied>> {
  const sources = plan.calendar ? [plan.source, plan.calendar] : [plan.source];
  yield* authorize;
  const version = yield* reviewSources(reader, sources);
  const day = DateTime.startOf(DateTime.setZoneNamedUnsafe(at, plan.timeZone), "day");
  const items: BriefEntry[] = [];
  const events: BriefEntry[] = [];
  const coverage: BriefCoverage[] = [];
  const meetings: MorningReport["meetings"][number][] = [];
  let limited = false;
  for (const source of sources) {
    const customer = source.kind === "mail";
    const since = DateTime.formatIso(customer ? DateTime.subtract(at, { hours: 24 }) : day);
    const until = DateTime.formatIso(customer ? at : DateTime.add(day, { days: 1 }));
    const { entries: records, state } = yield* readPages(reader, source, since, until, authorize);
    if (state === "truncated") limited = true;
    else if (state !== "checked") return yield* denied();
    coverage.push({
      key: source.key,
      state,
      since,
      lastSuccess: state === "checked" ? DateTime.formatIso(at) : null,
    });
    if (!customer) events.push(...records);
    if (customer) items.push(...records);
    else
      for (const entry of newest(records)) {
        if (entry.end && Date.parse(entry.end) > DateTime.toEpochMillis(at))
          meetings.push({ entry: entry.id, at: entry.at, title: entry.title });
      }
  }
  yield* authorize;
  const routes = reader.routes
    ? yield* reader.routes(plan.source).pipe(Effect.mapError(denied))
    : [];
  yield* authorize;
  if ((yield* reviewSources(reader, sources)) !== version) return yield* denied();
  const observedAt = DateTime.formatIso(at);
  const brief =
    plan.owner.kind === "home"
      ? withBriefTimes(
          {
            observedAt,
            version,
            coverage,
            entries: [...items, ...events],
            drafts: [],
            decisions: decisionsForDay({
              mail: items,
              calendar: events,
              complete: !!plan.calendar && !limited,
              now: DateTime.toEpochMillis(at),
              start: DateTime.toEpochMillis(day),
              end: DateTime.toEpochMillis(DateTime.add(day, { days: 1 })),
            }),
          },
          plan.timeZone,
        )
      : null;
  return {
    sourceVersion: version,
    observedAt,
    limited,
    meetings,
    brief,
    items: chooseReports(plan, items, routes, limited),
  };
});
