import { assert, it } from "@effect/vitest";
import { BotError, teamJobActive } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as Sqlite from "../persistence/Sqlite.ts";
import { preview, research, teamJob } from "./team.testkit.ts";
import * as TeamHistory from "./TeamHistory.ts";
import * as Runner from "./TeamRunner.ts";

const { request } = teamJob;
const { id } = request;
const start = { action: "start", request, fingerprint: preview.plan.fingerprint } as const;
const memberId = request.briefs[0]!.member.id;

const setup = Effect.gen(function* () {
  const history = yield* TeamHistory.make;
  const entered = yield* Deferred.make<void>();
  const release = yield* Deferred.make<void>();
  const stopped = yield* Deferred.make<void>();
  const calls: string[] = [];
  const reviewing = yield* Deferred.make<void>();
  let blockedMember = memberId;
  let blockReview = false;
  let allowed = true;
  const verify = Effect.suspend(() =>
    allowed ? Effect.undefined : Effect.fail(new BotError({ code: "denied", message: "revoked" })),
  );
  const runner = yield* Runner.make({
    history,
    authority: { prepare: () => Effect.succeed({ preview, verify }) },
    answers: {
      answer: (_, __, member) =>
        Effect.gen(function* () {
          calls.push(member);
          if (member === blockedMember) {
            yield* Deferred.succeed(entered, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
              Effect.onInterrupt(() => Deferred.succeed(stopped, undefined)),
            );
          }
          return member === request.lead.id ? "May [1]." : "Reply";
        }),
      review: (job) =>
        Effect.gen(function* () {
          calls.push("review");
          if (blockReview)
            return yield* Deferred.succeed(reviewing, undefined).pipe(
              Effect.andThen(Effect.never),
              Effect.onInterrupt(() => Deferred.succeed(stopped, undefined)),
            );
          return job.steps.map((item) => item.phase).join(",");
        }),
    },
  });
  const result = history.observe({ leadId: request.lead.id, threadId: null }).pipe(
    Stream.flatMap((jobs) => Stream.fromIterable(jobs)),
    Stream.filter((job) => !teamJobActive(job)),
    Stream.runHead,
    Effect.map(Option.getOrThrow),
  );
  return {
    calls,
    holdLead: () => {
      blockedMember = request.lead.id;
    },
    holdReview: () => {
      blockReview = true;
    },
    reviewing: Deferred.await(reviewing),
    action: runner.action,
    result,
    entered: Deferred.await(entered),
    release: Deferred.succeed(release, undefined),
    stopped: Deferred.await(stopped),
    revoke: () => {
      allowed = false;
    },
  };
});

it.effect("checks the reviewed fingerprint and runs each brief and the review once", () =>
  Effect.gen(function* () {
    const run = yield* setup;
    assert.strictEqual(
      (yield* Effect.flip(run.action({ ...start, fingerprint: "stale" }))).code,
      "conflict",
    );
    assert.isEmpty(run.calls);
    yield* Effect.all([run.action(start), run.action(start)], { concurrency: 2 });
    yield* run.entered;
    yield* run.release;
    const result = yield* run.result;
    assert.strictEqual(result.phase, "completed");
    assert.strictEqual(result.review, "completed,completed");
    yield* run.action(start);
    assert.lengthOf(run.calls, 3);
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("stops just one call, preserves its sibling and reviews the partial result", () =>
  Effect.gen(function* () {
    const run = yield* setup;
    yield* run.action(start);
    yield* run.entered;
    yield* run.action({ action: "stop", id, memberId });
    yield* run.stopped;
    const result = yield* run.result;
    assert.strictEqual(result.phase, "partial");
    assert.strictEqual(result.review, "stopped,completed");
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("stops the entire group before review", () =>
  Effect.gen(function* () {
    const run = yield* setup;
    yield* run.action(start);
    yield* run.entered;
    yield* run.action({ action: "stop", id });
    yield* run.stopped;
    assert.strictEqual((yield* run.result).phase, "stopped");
    assert.notInclude(run.calls, "review");
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("keeps both replies when stopped during lead review", () =>
  Effect.gen(function* () {
    const run = yield* setup;
    run.holdReview();
    yield* run.action(start);
    yield* run.entered;
    yield* run.release;
    yield* run.reviewing;
    yield* run.action({ action: "stop", id });
    yield* run.stopped;
    const job = yield* run.result;
    assert.strictEqual(job.phase, "stopped");
    assert.deepEqual(
      job.steps.map((item) => item.result),
      ["Reply", "Reply"],
    );
    assert.isNull(job.review);
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("keeps a late reply out of the review after access changes", () =>
  Effect.gen(function* () {
    const run = yield* setup;
    yield* run.action(start);
    yield* run.entered;
    run.revoke();
    yield* run.release;
    const job = yield* run.result;
    assert.isNull(job.steps[0]!.result);
    assert.isNull(job.review);
    assert.notInclude(run.calls, "review");
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("a repeated research approval makes one call to the lead with no follow-up", () =>
  Effect.gen(function* () {
    const run = yield* setup;
    const approval = { ...start, request: research };
    yield* Effect.all([run.action(approval), run.action(approval)], { concurrency: 2 });
    const result = yield* run.result;
    assert.strictEqual(result.phase, "completed");
    assert.strictEqual(result.steps[0]?.result, "May [1].");
    assert.isNull(result.review);
    yield* run.action(approval);
    assert.deepEqual(run.calls, [request.lead.id]);
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("stops the research call and leaves it stopped after a replay", () =>
  Effect.gen(function* () {
    const run = yield* setup;
    run.holdLead();
    const approval = { ...start, request: research };
    yield* run.action(approval);
    yield* run.entered;
    yield* run.action({ action: "stop", id });
    yield* run.stopped;
    yield* run.action(approval);
    const result = yield* run.result;
    assert.strictEqual(result.phase, "stopped");
    assert.isNull(result.steps[0]?.result);
    assert.deepEqual(run.calls, [request.lead.id]);
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("marks sources left uncited as partial without a second model request", () =>
  Effect.gen(function* () {
    const run = yield* setup;
    yield* run.action({
      ...start,
      request: {
        ...research,
        research: [...research.research, { title: "Update", text: "Now June." }],
      },
    });
    const result = yield* run.result;
    assert.strictEqual(result.phase, "partial");
    assert.strictEqual(result.steps[0]?.result, "May [1].");
    assert.deepEqual(run.calls, [request.lead.id]);
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);
