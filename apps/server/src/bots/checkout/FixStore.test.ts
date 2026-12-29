import { assert, it } from "@effect/vitest";
import { ProjectId, ThreadId, RunId, type FixJob } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as Store from "./FixStore.ts";

const job: FixJob = {
  jobId: "0b2a4104-14e9-481a-8fb3-18b7de070a01",
  revision: 1,
  origin: { kind: "home", id: "e1530873-9326-4bbc-8e73-d83991796c93", revision: 1 },
  projectId: ProjectId.make("shop"),
  workspaceRoot: "/store",
  projectTitle: "Shop",
  baseSha: "a".repeat(40),
  worktreePath: "/store-2",
  phase: "proposed",
  source: "text",
  guest: true,
  access: "repair",
  worker: null,
  workerName: null,
  threadId: null,
  runId: null,
  baselineId: null,
  afterId: null,
  updatedAt: "2026-03-09T12:30:00.000Z",
  expiresAt: "2026-03-09T12:40:00.000Z",
  reason: null,
};

it.effect(
  "accepts one approval and refuses a late completion or another approval for the same job",
  () =>
    Effect.gen(function* () {
      const one = yield* Store.make;
      const two = yield* Store.make;
      yield* one.create(job);
      yield* two
        .create({ ...job, jobId: "7cfa704d-e700-497f-be22-ecaa24b05340" })
        .pipe(Effect.flip);
      const claims = yield* Effect.forEach(
        [one, two],
        (store) => store.change(job, { phase: "preparing" }).pipe(Effect.result),
        { concurrency: "unbounded" },
      );
      assert.strictEqual(claims.filter((item) => item._tag === "Success").length, 1);
      const active = yield* one.read(job.jobId);
      const stop = yield* two.change(active, { phase: "stopped" });
      yield* one.change(active, { phase: "verified" }).pipe(Effect.flip);
      yield* two.current(job).pipe(Effect.flip);
      assert.deepEqual(yield* one.read(job.jobId), stop);
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect(
  "finds a verified incident outside the visible cards without matching an unrelated report",
  () =>
    Effect.gen(function* () {
      const store = yield* Store.make;
      const incident: FixJob = {
        ...job,
        phase: "verified",
        source: "support",
        assignment: {
          id: job.jobId,
          revision: 1,
          source: { key: "support", revision: 1 },
          entry: "report",
          entryRevision: 1,
        },
      };
      yield* store.create(incident);
      for (let i = 1; i <= 9; i++) {
        yield* store.create({
          ...job,
          phase: "expired",
          jobId: `77aeee4e-08c5-4fcc-83c7-c8f2f7548eb${i}`,
          updatedAt: `2026-03-09T12:3${i}:00.000Z`,
        });
      }
      assert.lengthOf(yield* store.at(incident.origin), 8);
      assert.isFalse(
        (yield* store.at(incident.origin)).some((entry) => entry.jobId === incident.jobId),
      );
      assert.deepEqual(yield* store.matching(incident), [incident]);
      assert.deepEqual(
        yield* store.matching({
          ...incident,
          assignment: { ...incident.assignment!, entryRevision: 2 },
        }),
        [],
      );
      assert.deepEqual(yield* store.matching(job), []);
    }).pipe(Effect.provide(Sqlite.layerMemory)),
);

it.effect("recovery preserves identifiers and never resends an interrupted run", () =>
  Effect.gen(function* () {
    const store = yield* Store.make;
    const threadId = ThreadId.make("exact-worker");
    const runId = RunId.make("only-run");
    const row = yield* store.create(job);
    const approved = yield* store.change(row, { phase: "preparing", approvedByDevice: "mobile" });
    const running = yield* store.change(approved, { phase: "checking", threadId, runId });
    const recovered = yield* Store.make;
    yield* recovered.recover;
    yield* recovered.recover;
    const [owned] = yield* recovered.at(job.origin);
    const [worker] = yield* recovered.at({ kind: "thread", threadId });
    assert.strictEqual(owned?.phase, "stopped");
    assert.strictEqual(owned?.approvedByDevice, "mobile");
    assert.strictEqual(owned?.reason, "interrupted");
    assert.deepEqual(owned, worker);
    assert.strictEqual(worker?.runId, runId);
    assert.deepEqual(yield* recovered.at({ kind: "thread", threadId: ThreadId.make("other") }), []);
    yield* store.change(running, { phase: "verified" }).pipe(Effect.flip);
  }).pipe(Effect.provide(Sqlite.layerMemory)),
);
