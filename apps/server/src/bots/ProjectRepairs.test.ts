import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
  BotError,
  RunId,
  WS_METHODS,
  type BotDirectory,
  clientRpcRequiredScopes,
  ThreadId,
  type ProjectRepair,
  type OrchestrationV2RunStatus,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as Sqlite from "../persistence/Sqlite.ts";
import { denied } from "./checkout/FixAuthority.ts";
import { proposal } from "./repair.testkit.ts";
import * as Store from "./RepairStore.ts";
import * as Repairs from "./ProjectRepairs.ts";
const layer = Layer.mergeAll(Sqlite.layerMemory, NodeCrypto.layer);
const request = {
  ...proposal,
  check: { path: "cart.ts", text: "due", expectation: "contains" as const },
};
const before = { passed: false, checkedAt: proposal.createdAt, revision: "e".repeat(64) };
const after = { ...before, passed: true, revision: "f".repeat(64) };
const runId = RunId.make("first");
const offline = new BotError({ code: "offline", message: "Lost connection." });

const setup = Effect.gen(function* () {
  const state = {
    status: "running" as OrchestrationV2RunStatus,
    permission: true,
    restricted: false,
    offline: false,
    lostReceipt: false,
    attempts: 0,
    stops: 0,
    providerRevision: proposal.providerRevision,
    baseSha: proposal.baseSha,
    reproduces: true,
  };
  const prepared = yield* Deferred.make<void>();
  const proceed = yield* Deferred.make<void>();
  const access = () =>
    state.permission
      ? Effect.succeed({
          workerName: null,
          workspaceRoot: proposal.workspaceRoot,
          projectTitle: proposal.projectTitle,
          providerRevision: state.providerRevision,
        })
      : Effect.fail(denied());
  const inputs = {
    authority: {
      access,
      visible: () => Effect.as(access(), undefined),
      conditions: () => Effect.succeed({ conditions: "c".repeat(64) }),
      changes: Stream.empty,
    },
    checks: {
      baseline: () =>
        Effect.succeed({
          identity: proposal.identity,
          baseSha: state.baseSha,
          before: state.reproduces ? before : after,
        }),
      verify: () => Effect.succeed(state.attempts ? after : before),
    },
    worker: {
      prepare: () =>
        Deferred.succeed(prepared, undefined).pipe(
          Effect.andThen(Deferred.await(proceed)),
          Effect.as("/private"),
        ),
      start: (_job: ProjectRepair, validate: Effect.Effect<void, ReturnType<typeof denied>>) =>
        validate.pipe(
          Effect.andThen(
            Effect.suspend(() => {
              state.attempts++;
              return state.lostReceipt ? Effect.fail(offline) : Effect.succeed(runId);
            }),
          ),
        ),
      stop: (job: ProjectRepair) =>
        Effect.sync(() => {
          assert.strictEqual(job.runId, runId);
          state.stops++;
          return undefined;
        }),
      current: () =>
        Effect.gen(function* () {
          if (state.offline) return yield* offline;
          if (!state.attempts) return null;
          return { id: runId, status: state.status, restricted: state.restricted };
        }),
      changes: () => Stream.empty,
    },
  };
  const api = yield* Repairs.make(inputs);
  const create = api.action({ action: "propose", request });
  const { id } = yield* create;
  const approve = api.action({ action: "approve", id }, "mobile");
  const resume = Deferred.succeed(proceed, undefined);
  const observe = (phase: ProjectRepair["phase"], source = api) =>
    source.feed(request.origin).pipe(
      Stream.filter((rows) => rows[0]?.job.phase === phase),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
    );
  return {
    state,
    api,
    approve,
    create,
    id,
    resume,
    prepared: Deferred.await(prepared),
    observe,
    inputs,
    accepted: Effect.gen(function* () {
      const store = yield* Store.make;
      state.attempts = 1;
      return yield* store.save(
        {
          ...(yield* store.get(id)),
          approvedByDevice: "mobile",
          threadId: ThreadId.make("repair-" + id),
          worktreePath: "/private",
          phase: "starting",
        },
        "pending",
      );
    }),
  };
});

it.effect("claims once, shows the original run, and checks only a completed worker", () =>
  Effect.gen(function* () {
    const { state, api, id, resume, observe, inputs } = yield* setup;
    const clients = ["desktop", "mobile"] as const;
    const claims = yield* Effect.forEach(
      clients,
      (device) => Effect.result(api.action({ action: "approve", id }, device)),
      { concurrency: 2 },
    );
    assert.lengthOf(
      claims.filter((r) => r._tag === "Success"),
      1,
    );
    const winner = clients[claims.findIndex((r) => r._tag === "Success")];
    assert.propertyVal((yield* observe("starting"))[0]!.job, "approvedByDevice", winner);
    yield* resume;
    const [item] = yield* observe("launched");
    assert.strictEqual(item?.status, "running");
    assert.notProperty(item?.job, "providerRevision");
    const restarted = yield* Repairs.make(inputs);
    const retry = yield* restarted.action({ action: "approve", id }, "tablet").pipe(Effect.flip);
    assert.strictEqual(retry.code, "conflict");
    const rows = yield* restarted
      .feed(request.origin)
      .pipe(Stream.runHead, Effect.map(Option.getOrThrow));
    assert.propertyVal(rows[0]!.job, "approvedByDevice", winner);
    assert.strictEqual(state.attempts, 1);
    const check = api.action({ action: "check", id });
    assert.isTrue(yield* Effect.isFailure(check));
    yield* api.action({ action: "stop", id });
    assert.strictEqual(state.stops, 1);
    state.status = "completed";
    assert.deepEqual((yield* check).observation, after);
    const [review] = yield* observe("launched");
    assert.ok(review && review.job.phase === "launched");
    assert.deepEqual(review.job.lastCheck, after);
    assert.deepEqual((yield* (yield* Store.make).get(id)).lastCheck, after);
    const owner = request.origin.kind === "home" ? request.origin.id : "";
    assert.deepEqual(yield* api.kept(owner), [], "A passing check alone is not kept");
    yield* api.action({ action: "keep", id, tested: after });
    const [lesson] = yield* api.kept(owner);
    assert.deepInclude(lesson, { kind: "file", jobId: id, revision: after.revision });
    assert.deepEqual(yield* api.source(id, lesson!.test), request.check);
    assert.isNull(yield* api.source(id, after.revision));
    state.permission = false;
    assert.isTrue(yield* Effect.isFailure(check));
    assert.deepEqual(
      yield* api.feed(request.origin).pipe(Stream.runHead, Effect.map(Option.getOrThrow)),
      [],
    );
  }).pipe(Effect.provide(layer)),
);

it.effect("ignores a device supplied with a proposal or an unattributed approval", () =>
  Effect.gen(function* () {
    const { api, id, observe, resume } = yield* setup;
    yield* api.action({ action: "dismiss", id });
    const forged = { ...request, approvedByDevice: "desktop" };
    const next = yield* api.action({ action: "propose", request: forged });
    assert.notProperty((yield* observe("pending"))[0]!.job, "approvedByDevice");
    const approval = { action: "approve" as const, id: next.id, approvedByDevice: "tablet" };
    yield* api.action(approval);
    yield* resume;
    assert.notProperty((yield* observe("launched"))[0]!.job, "approvedByDevice");
  }).pipe(Effect.provide(layer)),
);

it.effect("a changed source, provider, or expired approval cannot start work", () =>
  Effect.gen(function* () {
    const { state, create, approve } = yield* setup;
    state.baseSha = "c".repeat(40);
    assert.isTrue(yield* Effect.isFailure(approve));
    state.baseSha = proposal.baseSha;
    state.providerRevision = "d".repeat(64);
    assert.isTrue(yield* Effect.isFailure(approve));
    state.providerRevision = proposal.providerRevision;
    yield* TestClock.adjust("10 minutes");
    assert.isTrue(yield* Effect.isFailure(approve));
    state.reproduces = false;
    assert.strictEqual((yield* create.pipe(Effect.flip)).code, "invalid");
    assert.strictEqual(state.attempts, 0);
  }).pipe(Effect.provide(layer)),
);

it.effect.each(["stop", "switch"])("refuses dispatch after %s during checkout", (action) =>
  Effect.gen(function* () {
    const { id, state, api, approve, resume, prepared, observe } = yield* setup;
    yield* approve;
    yield* prepared;
    if (action === "stop") {
      state.offline = true;
      yield* api.action({ action: "stop", id });
      state.offline = false;
    } else state.providerRevision = "f".repeat(64);
    yield* resume;
    const [interrupted] = yield* observe("interrupted");
    assert.propertyVal(interrupted!.job, "threadId", null);
    yield* api.action({ action: "dismiss", id });
    assert.strictEqual(state.attempts, 0);
  }).pipe(Effect.provide(layer)),
);

it.effect.each(["status refresh", "Stop"])(
  "%s recovers the accepted launch after a dropped restart read without replaying it",
  (recovery) =>
    Effect.gen(function* () {
      const { state, inputs, id, accepted, observe } = yield* setup;
      const store = yield* Store.make;
      const starting = yield* accepted;
      const dropped = yield* Deferred.make<void>();
      state.offline = true;
      const restarted = yield* Repairs.make({
        ...inputs,
        worker: {
          ...inputs.worker,
          current: () =>
            inputs.worker
              .current()
              .pipe(Effect.tapError(() => Deferred.succeed(dropped, undefined))),
        },
      });
      yield* Deferred.await(dropped);
      assert.deepEqual(yield* store.get(id), starting);
      const rows = restarted
        .feed(request.origin)
        .pipe(Stream.runHead, Effect.map(Option.getOrThrow));
      const hidden = { phase: "restricted" as const, id, createdAt: starting.createdAt };
      assert.deepEqual(yield* rows, [{ job: hidden, status: null }]);
      assert.isTrue(yield* Effect.isFailure(restarted.action({ action: "dismiss", id })));
      assert.strictEqual(
        (yield* restarted.action({ action: "stop", id }).pipe(Effect.flip)).code,
        "offline",
      );
      assert.deepEqual(yield* store.get(id), starting);
      state.offline = false;
      if (recovery === "Stop") {
        state.permission = false;
        assert.deepEqual(yield* rows, [{ job: hidden, status: "running" }]);
        yield* restarted.action({ action: "stop", id });
        assert.strictEqual(state.stops, 1);
      } else {
        yield* TestClock.adjust("1 second");
        yield* observe("launched", restarted);
        assert.strictEqual(state.stops, 0);
      }
      assert.deepEqual(yield* store.get(id), { ...starting, phase: "launched", runId });
      assert.strictEqual(state.attempts, 1);
    }).pipe(Effect.provide(layer)),
);

it.effect("Stop during a lost launch receipt interrupts the accepted run", () =>
  Effect.gen(function* () {
    const { state, inputs, id, resume, observe } = yield* setup;
    const reading = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    state.lostReceipt = true;
    const api = yield* Repairs.make({
      ...inputs,
      worker: {
        ...inputs.worker,
        current: () =>
          Effect.gen(function* () {
            if (yield* Deferred.succeed(reading, undefined)) yield* Deferred.await(release);
            return yield* inputs.worker.current();
          }),
      },
    });
    yield* api.action({ action: "approve", id });
    yield* resume;
    yield* Deferred.await(reading);
    const stop = yield* api
      .action({ action: "stop", id })
      .pipe(Effect.forkChild({ startImmediately: true }));
    yield* Deferred.succeed(release, undefined);
    yield* Fiber.join(stop);
    assert.strictEqual(state.stops, 1);
    assert.strictEqual(state.attempts, 1);
    assert.strictEqual((yield* observe("launched", api))[0]?.status, "running");
  }).pipe(Effect.provide(layer)),
);

it.effect("a second service cannot mistake an in-flight dispatch for a missing launch", () =>
  Effect.gen(function* () {
    const { state, inputs, id, resume, observe } = yield* setup;
    const dispatching = yield* Deferred.make<void>();
    const accept = yield* Deferred.make<void>();
    const original = yield* Repairs.make({
      ...inputs,
      worker: {
        ...inputs.worker,
        start: (job, validate) =>
          Deferred.succeed(dispatching, undefined).pipe(
            Effect.andThen(Deferred.await(accept)),
            Effect.andThen(inputs.worker.start(job, validate)),
          ),
      },
    });
    yield* original.action({ action: "approve", id });
    yield* resume;
    yield* Deferred.await(dispatching);
    const restarted = yield* Repairs.make(inputs);
    const stop = yield* restarted
      .action({ action: "stop", id })
      .pipe(Effect.forkChild({ startImmediately: true }));
    yield* Deferred.succeed(accept, undefined);
    yield* Fiber.join(stop);
    assert.strictEqual(state.attempts, 1);
    assert.strictEqual(state.stops, 1);
    assert.strictEqual((yield* observe("launched", restarted))[0]?.status, "running");
  }).pipe(Effect.provide(layer)),
);

it.effect("a live feed recovers a dropped worker read without another status event", () =>
  Effect.gen(function* () {
    const { state, api, approve, resume, observe } = yield* setup;
    yield* approve;
    yield* resume;
    const [launched] = yield* observe("launched");
    const hidden = yield* Deferred.make<void>();
    state.offline = true;
    const feed = yield* api.feed(request.origin).pipe(
      Stream.tap(([row]) =>
        row?.job.phase === "restricted" ? Deferred.succeed(hidden, undefined) : Effect.void,
      ),
      Stream.take(2),
      Stream.runCollect,
      Effect.forkChild,
    );
    yield* Deferred.await(hidden);
    state.offline = false;
    yield* TestClock.adjust("1 second");
    const [, restored] = yield* Fiber.join(feed);
    assert.deepEqual(restored, [launched]);
  }).pipe(Effect.provide(layer)),
);

it.effect.each(["permission", "archive", "offline"])(
  "%s hides details but leaves the original run stoppable",
  (reason) =>
    Effect.gen(function* () {
      const { state, api, approve, id, resume, observe } = yield* setup;
      yield* approve;
      yield* resume;
      const [before] = yield* observe("launched");
      if (reason === "offline") state.offline = true;
      else if (reason === "archive") state.restricted = true;
      else state.permission = false;
      const rows = api.feed(request.origin).pipe(Stream.runHead, Effect.map(Option.getOrThrow));
      assert.deepEqual(yield* rows, [
        {
          job: { phase: "restricted", id, createdAt: before!.job.createdAt },
          status: state.offline ? null : "running",
        },
      ]);
      assert.isTrue(yield* Effect.isFailure(api.action({ action: "dismiss", id })));
      if (state.offline) {
        state.offline = false;
        state.restricted = true;
      }
      yield* api.action({ action: "stop", id });
      assert.strictEqual(state.stops, 1);
      state.status = "completed";
      assert.deepEqual(yield* rows, []);
      const owner = request.origin;
      assert.ok(owner.kind === "home");
      const history = api
        .feed({ kind: "home", id: owner.id, restrictedHistory: true })
        .pipe(Stream.runHead, Effect.map(Option.getOrThrow));
      assert.deepEqual(yield* history, [
        {
          job: {
            phase: "restricted",
            id,
            createdAt: before!.job.createdAt,
            hiddenResult: state.restricted ? "worker" : "access",
          },
          status: null,
        },
      ]);
      assert.isTrue(yield* Effect.isFailure(api.action({ action: "check", id })));
      state.restricted = false;
      state.permission = true;
      const [restored] = yield* history;
      assert.ok(restored?.job.phase === "launched");
      assert.strictEqual(restored.job.runId, runId);
      assert.strictEqual(state.attempts, 1);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "shows a scoped Home cue without sending the task or a review to a new bot revision",
  () =>
    Effect.gen(function* () {
      const { state, api, approve, resume, observe, id } = yield* setup;
      const owner = proposal.origin;
      assert.ok(owner.kind === "home");
      const directory: BotDirectory = {
        bots: [
          {
            id: owner.id,
            revision: owner.revision,
            enabled: true,
            name: "Loopy",
            avatar: "Sunny",
            needsReview: false,
            toolCount: 0,
            homeThreadId: null,
            modelSelection: null,
            pending: 0,
          },
        ],
        connectors: [],
      };
      const scopes = clientRpcRequiredScopes(WS_METHODS.repairFeed, {});
      const row = (rights = scopes, revision = 1) =>
        api
          .directory(
            Stream.succeed({
              ...directory,
              bots: directory.bots.map((b) => ({ ...b, revision })),
            }).pipe(Stream.concat(Stream.never)),
            rights,
          )
          .pipe(
            Stream.runHead,
            Effect.map(Option.getOrThrow),
            Effect.map((data) => data.bots[0]?.repair),
          );
      assert.isUndefined(yield* row([]));
      assert.isUndefined(yield* row(scopes, 2));
      assert.deepEqual(yield* row(), { status: "approval", updatedAt: "1970-01-01T00:00:00.000Z" });
      yield* approve;
      yield* resume;
      yield* observe("launched");
      assert.strictEqual((yield* row())?.status, "working");
      state.status = "waiting";
      assert.strictEqual((yield* row())?.status, "waiting");
      state.restricted = true;
      assert.isUndefined(yield* row());
      state.restricted = false;
      state.status = "completed";
      assert.strictEqual((yield* row())?.status, "repairDone");
      yield* api.action({ action: "check", id });
      assert.deepEqual(yield* row(), { status: "filePassed", updatedAt: after.checkedAt });
      yield* api.action({ action: "dismiss", id });
      assert.isUndefined(yield* row());
    }).pipe(Effect.provide(layer)),
);
