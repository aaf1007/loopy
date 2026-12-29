import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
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

const setup = Effect.gen(function* () {
  const state = {
    status: "running" as OrchestrationV2RunStatus,
    permission: true,
    restricted: false,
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
    authority: { access, visible: () => Effect.as(access(), undefined), changes: Stream.empty },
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
            Effect.sync(() => {
              state.attempts++;
              return runId;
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
        state.attempts
          ? Effect.succeed({ id: runId, status: state.status, restricted: state.restricted })
          : Effect.fail(denied()),
      changes: () => Stream.empty,
    },
  };
  const api = yield* Repairs.make(inputs);
  const create = api.action({ action: "propose", request });
  const { id } = yield* create;
  const approve = api.action({ action: "approve", id }, "mobile");
  const resume = Deferred.succeed(proceed, undefined);
  const observe = (phase: ProjectRepair["phase"]) =>
    api.feed(request.origin).pipe(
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
    if (action === "stop") yield* api.action({ action: "stop", id });
    else state.providerRevision = "f".repeat(64);
    yield* resume;
    yield* observe("interrupted");
    assert.strictEqual(state.attempts, 0);
  }).pipe(Effect.provide(layer)),
);

it.effect("recovers a launch already accepted before restart without dispatching twice", () =>
  Effect.gen(function* () {
    const { state, inputs, id } = yield* setup;
    const store = yield* Store.make;
    const starting = {
      ...(yield* store.get(id)),
      threadId: ThreadId.make("worker"),
      phase: "starting" as const,
    };
    yield* store.save(starting, "pending");
    state.attempts = 1;
    yield* Repairs.make(inputs);
    assert.strictEqual((yield* store.get(id)).runId, runId);
    assert.strictEqual(state.attempts, 1);
  }).pipe(Effect.provide(layer)),
);

it.effect.each(["permission", "archive"])(
  "a %s change hides details but leaves the original run stoppable",
  (reason) =>
    Effect.gen(function* () {
      const { state, api, approve, id, resume, observe } = yield* setup;
      yield* approve;
      yield* resume;
      const [before] = yield* observe("launched");
      if (reason === "archive") state.restricted = true;
      else state.permission = false;
      const rows = api.feed(request.origin).pipe(Stream.runHead, Effect.map(Option.getOrThrow));
      assert.deepEqual(yield* rows, [
        { job: { phase: "restricted", id, createdAt: before!.job.createdAt }, status: "running" },
      ]);
      assert.isTrue(yield* Effect.isFailure(api.action({ action: "dismiss", id })));
      yield* api.action({ action: "stop", id });
      assert.strictEqual(state.stops, 1);
      state.status = "completed";
      assert.deepEqual(yield* rows, []);
      assert.isTrue(yield* Effect.isFailure(api.action({ action: "check", id })));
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
