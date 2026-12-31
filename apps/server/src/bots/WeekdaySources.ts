import {
  BotError,
  type WeekdayPlan,
  type WeekdayReceipt,
  type BriefSource,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as Authority from "./RepairAuthority.ts";
import type * as Brief from "./BotBrief.ts";
import type * as Google from "./GoogleBrief.ts";
import { BotService } from "./BotService.ts";
import { readPages } from "./BriefReader.ts";
import { denied } from "./checkout/FixAuthority.ts";

type Check = Effect.Effect<void, BotError>;
const invalid = () =>
  new BotError({ code: "invalid", message: "Choose a source and review the time on this host." });

export const make = Effect.fn("WeekdaySources.make")(function* ({
  google,
  authority,
  brief,
}: {
  google: Pick<Google.Service, "access" | "session">;
  authority: Pick<Effect.Success<typeof Authority.make>, "scope">;
  brief: Pick<Effect.Success<typeof Brief.make>, "scoped">;
}) {
  const bots = yield* BotService;
  const apps = Effect.fn("WeekdaySources.apps")(function* (plan: WeekdayPlan) {
    yield* bots.requireRevision(plan, "routine");
    const selected: BriefSource[] = [];
    if (!plan.sources.length) return selected;
    const access = yield* google.access;
    if (access.unavailable) return yield* denied();
    for (const ref of plan.sources) {
      const source = access.sources.find(
        (s) => s.key === ref.key && s.kind === ref.kind && s.revision === ref.revision,
      );
      if (
        !source ||
        source.sample ||
        !source.botIds?.includes(plan.id) ||
        source.readGrants?.find((grant) => grant.id === plan.id)?.version !== ref.grant
      )
        return yield* denied();
      selected.push(source);
    }
    return selected;
  });
  const verify = Effect.fn("WeekdaySources.verify")(function* (plan: WeekdayPlan) {
    const { sources, projectIds } = plan;
    if (
      (!sources.length && !projectIds.length) ||
      new Set(sources.map((s) => s.kind)).size !== sources.length ||
      new Set(projectIds).size !== projectIds.length
    )
      return yield* invalid();
    yield* DateTime.zoneMakeNamedEffect(plan.timeZone).pipe(Effect.mapError(invalid));
    const selected = yield* apps(plan);
    for (const projectId of projectIds) {
      yield* authority.scope({ kind: "home", id: plan.id, revision: plan.revision }, projectId);
    }
    return selected;
  });

  const read = Effect.fn("WeekdaySources.read")(function* (plan: WeekdayPlan, current: Check) {
    yield* current;
    const selected = yield* verify(plan);
    const guard = current.pipe(Effect.andThen(apps(plan)), Effect.asVoid);
    const at = yield* DateTime.now;
    const day = DateTime.startOf(DateTime.setZoneNamedUnsafe(at, plan.timeZone), "day");
    let mail: WeekdayReceipt["mail"];
    let calendar: WeekdayReceipt["calendar"];
    let projects: WeekdayReceipt["projects"];
    let incomplete = false;
    if (selected.length) {
      const session = yield* google.session(guard);
      for (const source of selected) {
        const inbox = source.kind === "mail";
        const since = inbox ? DateTime.subtract(at, { hours: 24 }) : day;
        const until = inbox ? at : DateTime.add(day, { days: 1 });
        const { entries, state } = yield* readPages(
          session,
          source,
          DateTime.formatIso(since),
          DateTime.formatIso(until),
          guard,
          plan.timeZone,
        );
        if (state === "denied") return yield* denied();
        if (state !== "checked") {
          incomplete = true;
          if (state !== "truncated") continue;
        }
        if (inbox) mail = entries.length;
        else {
          const next = entries
            .filter((e) => !e.allDay && Date.parse(e.at) >= DateTime.toEpochMillis(at))
            .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))[0];
          calendar = { total: entries.length, next: next?.at ?? null };
        }
      }
    }
    if (plan.projectIds.length) {
      const work = yield* brief.scoped(plan.projectIds, guard);
      if (work.unavailable.length) incomplete = true;
      if (work.unavailable.length < plan.projectIds.length)
        projects = { total: work.total, working: work.working };
    }
    yield* current;
    yield* verify(plan);
    const state =
      mail === undefined && !calendar && !projects ? "failed" : incomplete ? "partial" : "ready";
    return {
      state,
      ...(mail !== undefined ? { mail } : {}),
      ...(calendar ? { calendar } : {}),
      ...(projects ? { projects } : {}),
    } satisfies Omit<WeekdayReceipt, "dueAt" | "updatedAt">;
  }, Effect.scoped);

  return { verify, read };
});
