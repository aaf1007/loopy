import {
  BotError,
  acceptsWorkRevision,
  clientRpcRequiredScopes,
  isCodingAgent,
  WS_METHODS,
  type AuthEnvironmentScope,
  type BotDirectory,
  type BotSummary,
  type WeekdayChange,
  type WeekdayPlan,
  type WeekdayReceipt,
  type WeekdaySnapshot,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { BotService } from "./BotService.ts";
import { conflict } from "./BotStore.ts";
import { denied } from "./checkout/FixAuthority.ts";
import type * as Sources from "./WeekdaySources.ts";
import * as Store from "./WeekdayStore.ts";
import { nextWeekday, readLimitMs, weekdayStep } from "./WeekdayWindow.ts";

const changed = (error: BotError) =>
  ["missing", "denied", "disabled", "conflict", "invalid"].includes(error.code);
const now = DateTime.now.pipe(Effect.map(DateTime.toEpochMillis));

export const make = Effect.fn("WeekdayBriefs.make")(function* ({
  sources,
  changes,
  zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
}: {
  sources: Effect.Success<ReturnType<typeof Sources.make>>;
  changes: Stream.Stream<unknown, BotError>;
  zone?: () => string;
}) {
  const bots = yield* BotService;
  const store = yield* Store.make;
  const random = yield* SecureRandom.SecureRandom;
  const wake = yield* Queue.dropping<void>(1);
  const verify = Effect.fn("WeekdayBriefs.verify")(function* (plan: WeekdayPlan) {
    if (plan.timeZone !== zone()) return yield* denied();
    yield* sources.verify(plan);
  });
  const block = Effect.fn("WeekdayBriefs.block")(function* (row: Store.Stored) {
    yield* store.save(row, {
      plan: {
        ...row.plan,
        state: "blocked",
        blockedAt: DateTime.formatIso(yield* DateTime.now),
        version: yield* random.uuidV4(),
      },
      receipt: null,
    });
  });
  const snapshot = Effect.fn("WeekdayBriefs.snapshot")(function* (
    row: Store.Stored | null,
  ): Effect.fn.Return<WeekdaySnapshot, BotError> {
    if (!row) return { timeZone: zone(), brief: null };
    const { plan, receipt } = row;
    if (plan.state === "active") {
      const valid = yield* Effect.result(verify(plan));
      if (valid._tag === "Failure") {
        if (!changed(valid.failure)) return yield* valid.failure;
        return { timeZone: zone(), brief: { plan: { ...plan, state: "blocked" }, receipt: null } };
      }
    }
    return { timeZone: zone(), brief: { plan, receipt } };
  });
  const feed = ({ id }: { id: string }) => store.observe(id).pipe(Stream.mapEffect(snapshot));

  const change = Effect.fn("WeekdayBriefs.change")(function* (input: WeekdayChange) {
    const row = yield* store.get(input.id);
    if ((row?.plan.version ?? null) !== input.version) return yield* conflict();
    if (input.action === "save") {
      yield* bots.requireRevision(input);
      const { id, revision, timeZone, hour, projectIds, sources: selection } = input;
      if (timeZone !== zone() || Option.isNone(DateTime.zoneMakeNamed(timeZone)))
        return yield* denied();
      const plan: WeekdayPlan = {
        id,
        revision,
        timeZone,
        hour,
        projectIds,
        sources: selection,
        version: yield* random.uuidV4(),
        state: "active",
        nextAt: nextWeekday(yield* DateTime.now, input),
      };
      yield* verify(plan);
      yield* store.save(row, { plan, receipt: null });
    } else {
      if (!row) return yield* conflict();
      if (input.action === "remove") yield* store.remove(row);
      else if (input.action === "pause") {
        const plan = { ...row.plan, version: yield* random.uuidV4(), state: "paused" as const };
        yield* store.save(row, { plan, receipt: null });
      } else if (input.action === "dismiss") {
        if (!row.receipt || row.receipt.dueAt !== input.dueAt || row.receipt.state === "running")
          return yield* conflict();
        yield* store.save(row, { plan: row.plan, receipt: null });
      }
    }
    yield* Queue.offer(wake, undefined);
  });
  const deliver = Effect.fn("WeekdayBriefs.deliver")(function* (row: Store.Stored, dueAt: string) {
    const { plan, payload } = row;
    const current = store.get(plan.id).pipe(
      Effect.filterOrFail((live) => live?.payload === payload && plan.timeZone === zone(), denied),
      Effect.asVoid,
    );
    const replaced = store.observe(plan.id).pipe(
      Stream.filter((live) => live?.payload !== payload),
      Stream.runHead,
      Effect.asVoid,
    );
    const run = Effect.gen(function* () {
      const read = yield* sources
        .read(plan, current)
        .pipe(Effect.timeoutOption(readLimitMs), Effect.result);
      if (read._tag === "Failure" && changed(read.failure)) return yield* block(row);
      const report =
        read._tag === "Success" && Option.isSome(read.success)
          ? read.success.value
          : { state: "failed" as const };
      const receipt: WeekdayReceipt = {
        ...report,
        dueAt,
        updatedAt: DateTime.formatIso(yield* DateTime.now),
      };
      yield* current;
      yield* store.save(row, { plan, receipt });
    });
    yield* Effect.raceFirst(run, replaced);
  });
  const advance = Effect.fn("WeekdayBriefs.advance")(function* (
    row: Store.Stored,
    step: Exclude<ReturnType<typeof weekdayStep>, null | { type: "wait" }>,
  ) {
    const updatedAt = DateTime.formatIso(yield* DateTime.now);
    if (step.type === "interrupted") {
      if (row.receipt)
        yield* store.save(row, {
          plan: row.plan,
          receipt: { dueAt: row.receipt.dueAt, updatedAt, state: "interrupted" },
        });
      return;
    }
    const valid = yield* Effect.result(verify(row.plan));
    if (valid._tag === "Failure") {
      if (changed(valid.failure)) return yield* block(row);
      return yield* valid.failure;
    }
    const dueAt = row.plan.nextAt;
    // The next slot is durable before the reader starts. A restarted host never retries an uncertain attempt.
    const claimed = yield* store.save(row, {
      plan: { ...row.plan, nextAt: step.nextAt },
      receipt: { dueAt, updatedAt, state: step.type === "run" ? "running" : "missed" },
    });
    if (step.type === "run") yield* deliver(claimed, dueAt);
  });

  const cycle = Effect.gen(function* () {
    const pending = yield* store.all;
    let until = Infinity;
    for (const row of pending) {
      const step = weekdayStep(row, yield* DateTime.now);
      if (!step) continue;
      if (step.type === "wait") {
        until = Math.min(until, step.until);
        continue;
      }
      yield* advance(row, step);
      return;
    }
    if (!Number.isFinite(until)) return yield* Queue.take(wake);
    const delay = Math.min(60_000, until - (yield* now));
    if (delay > 0) yield* Queue.take(wake).pipe(Effect.timeoutOption(delay));
  });
  const active = store.plans.pipe(
    Stream.map((rows) => rows.some((row) => row.plan.state === "active")),
    Stream.changes,
  );
  yield* active.pipe(
    Stream.switchMap((enabled) =>
      enabled ? Stream.merge(Stream.make(undefined), changes) : Stream.empty,
    ),
    Stream.runForEach(() =>
      Effect.gen(function* () {
        for (const row of yield* store.all) {
          if (row.plan.state !== "active") continue;
          const result = yield* Effect.result(verify(row.plan));
          if (result._tag === "Failure" && changed(result.failure))
            yield* block(row).pipe(Effect.ignore);
        }
      }),
    ),
    Effect.retry({ schedule: Schedule.spaced("30 seconds") }),
    Effect.forkScoped,
  );
  yield* cycle.pipe(
    Effect.catch(() => Effect.sleep("5 seconds")),
    Effect.forever,
    Effect.forkScoped,
  );
  type Notice = { revision: number; weekday: NonNullable<BotSummary["weekday"]> };
  const notices = yield* store.plans.pipe(
    Stream.map((rows) => {
      const current = new Map<string, Notice>();
      for (const { plan, receipt } of rows) {
        const { id, revision } = plan;
        if (plan.state === "blocked" && plan.blockedAt) {
          current.set(id, {
            revision,
            weekday: { status: "briefBlocked", updatedAt: plan.blockedAt },
          });
          continue;
        }
        if (plan.state !== "active" || !receipt) continue;
        const status =
          receipt.state === "ready"
            ? "briefReady"
            : receipt.state === "running"
              ? "briefReading"
              : "briefReview";
        current.set(id, { revision, weekday: { status, updatedAt: receipt.updatedAt } });
      }
      return current;
    }),
    Stream.catch(() => Stream.make(new Map<string, Notice>())),
    Stream.share({ capacity: 1, replay: 1, strategy: "sliding" }),
  );
  const directory = (
    source: Stream.Stream<BotDirectory, BotError>,
    scopes: readonly AuthEnvironmentScope[],
  ) => {
    const required = clientRpcRequiredScopes(WS_METHODS.botsWeekday, {});
    if (!required.every((right) => scopes.includes(right))) return source;
    return Stream.zipLatestWith(source, notices, (data, current) => {
      if (!current.size) return data;
      return {
        ...data,
        bots: data.bots.map((bot) => {
          const value = current.get(bot.id);
          return bot.enabled &&
            !isCodingAgent(bot) &&
            value &&
            acceptsWorkRevision(bot, value.revision)
            ? { ...bot, weekday: value.weekday }
            : bot;
        }),
      };
    });
  };
  return { feed, change, directory };
});
