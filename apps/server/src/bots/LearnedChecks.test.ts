import { assert, it } from "@effect/vitest";
import {
  RunId,
  ThreadId,
  type LearnedCheck,
  type LearnedCheckAction,
  type ProjectRepair,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { ServerConfig } from "../config.ts";
import { denied } from "./checkout/FixAuthority.ts";
import * as Learned from "./LearnedChecks.ts";
import { keptCheck, type KeptCheck } from "./LearnedNotes.ts";
import { learnedLayer as layer, learnedBots, shop, text } from "./learned.testkit.ts";
import { proposal } from "./repair.testkit.ts";
import * as Repairs from "./ProjectRepairs.ts";
import * as Store from "./RepairStore.ts";

const checkedAt = "2026-12-28T07:05:00.000Z";
const later = "2026-12-28T08:05:00.000Z";
const check = { path: "cart.ts", text: "jane@example.com", expectation: "excludes" as const };

const setup = Effect.gen(function* () {
  const host = yield* learnedBots;
  const { bots, id, revision } = host;
  const state = {
    permission: true,
    editAfterRead: false,
    passed: true,
    revision: "f".repeat(64),
    project: false,
    checkedAt,
  };
  const access = () => (state.permission ? Effect.undefined : Effect.fail(denied()));
  const scope = () => Effect.as(access(), { workspaceRoot: "/work/shop", projectTitle: "Shop" });
  const observation = () => ({
    passed: state.passed,
    revision: state.revision,
    checkedAt: state.checkedAt,
  });
  const launched: string[] = [];
  const store = yield* Store.make;
  const repairs = yield* Repairs.make({
    authority: {
      visible: access,
      conditions: bots.learnedConditions,
      changes: Stream.empty,
      access: () => Effect.fail(denied()),
    },
    checks: {
      baseline: () => Effect.fail(denied()),
      verify: () =>
        Effect.sync(() => {
          const result = observation();
          if (state.editAfterRead) state.revision = "e".repeat(64);
          return result;
        }),
    },
    worker: {
      prepare: () => Effect.fail(denied()),
      start: (job) => Effect.sync(() => launched.push(job.id)).pipe(Effect.as(RunId.make("no"))),
      stop: () => Effect.undefined,
      current: () =>
        Effect.succeed({ id: RunId.make("run"), status: "completed" as const, restricted: false }),
      changes: () => Stream.empty,
    },
  });
  const checkouts: KeptCheck[] = [];
  const make = Learned.make({
    repairs,
    fixes: { kept: () => Effect.succeed(checkouts), keptChanges: Stream.empty },
    authority: { scope, changes: Stream.empty },
    checks: {
      baseline: () =>
        Effect.sync(() => ({
          baseSha: "d".repeat(40),
          identity: proposal.identity,
          before: { ...observation(), passed: state.project },
        })),
    },
  });
  const repair = Effect.fn("repair")(function* (jobId: string) {
    const job: ProjectRepair = {
      ...proposal,
      id: jobId,
      origin: { kind: "home", id, revision },
      projectId: shop,
      task: "Jane Doe was charged twice",
      check,
      phase: "launched",
      worktreePath: "/private",
      threadId: ThreadId.make(jobId),
      runId: RunId.make("run"),
    };
    yield* store.save(job, null);
    return job;
  });
  const learned = yield* make;
  const read = (botId = id) =>
    learned.feed({ id: botId }).pipe(Stream.runHead, Effect.map(Option.getOrThrow));
  const rows = (botId = id) =>
    Effect.map(read(botId), ({ checks }) => checks.map(({ status }) => status));
  type Input = LearnedCheckAction extends infer A
    ? A extends unknown
      ? Omit<A, "id" | "revision">
      : never
    : never;
  const act = (input: Input) =>
    Effect.flatMap(bots.readLearned(id), ({ revision }) =>
      learned.action({ ...input, id, revision } as LearnedCheckAction),
    );
  const decide = (item: LearnedCheck, action: "accept" | "decline") => {
    const ref = { key: item.key, jobId: item.jobId, tested: item.revision };
    return act(
      action === "accept" ? { action, ...ref, text, setupId: item.setup!.id } : { action, ...ref },
    );
  };
  const checkAndKeep = Effect.fn("checkAndKeep")(function* (jobId: string) {
    const { observation: tested } = yield* repairs.action({ action: "check", id: jobId });
    return yield* repairs.action({ action: "keep", id: jobId, tested: tested! });
  });
  return {
    ...host,
    checkAndKeep,
    state,
    repairs,
    repair,
    make,
    learned,
    read,
    rows,
    act,
    decide,
    launched,
    checkouts,
  };
});
const jobs = ["0b2a4104-14e9-481a-8fb3-18b7de070a01", "7cfa704d-e700-497f-be22-ecaa24b05340"];

it.effect("requires the displayed pass, even if a different file revision would also pass", () =>
  Effect.gen(function* () {
    const { state, repairs, repair, rows } = yield* setup;
    const { id } = yield* repair(jobs[0]!);
    const tested = (yield* repairs.action({ action: "check", id })).observation!;
    state.revision = "e".repeat(64);
    const keep = repairs.action({ action: "keep", id, tested });
    assert.strictEqual((yield* keep.pipe(Effect.flip)).code, "conflict");
    assert.deepEqual(yield* rows(), []);
    const after = (yield* repairs.action({ action: "check", id })).observation!;
    assert.strictEqual((yield* keep.pipe(Effect.flip)).code, "conflict");
    yield* repairs.action({ action: "keep", id, tested: after });
    assert.deepEqual(yield* rows(), ["suggested"]);
  }).pipe(Effect.provide(layer)),
);

it.effect("offers only a kept file that still matches, and stores nothing before a decision", () =>
  Effect.gen(function* () {
    const { state, repairs, repair, checkAndKeep, read, rows, decide, other, sql } = yield* setup;
    const { id } = yield* repair(jobs[0]!);
    const tested = (yield* repairs.action({ action: "check", id })).observation!;
    assert.deepEqual(yield* rows(), [], "A passing check is not a decision to keep it");
    state.passed = false;
    assert.strictEqual(
      (yield* repairs.action({ action: "keep", id, tested }).pipe(Effect.flip)).code,
      "conflict",
    );
    state.passed = true;
    assert.deepEqual(yield* rows(), [], "Keeping a failed check records nothing");
    yield* checkAndKeep(id);
    const [offer] = (yield* read()).checks;
    assert.ok(offer?.status === "suggested");
    assert.strictEqual(offer.kind, "file");
    assert.strictEqual(offer.projectTitle, "Shop");
    assert.deepEqual(offer.check, check);
    assert.deepEqual(yield* rows(other), []);

    state.revision = "e".repeat(64);
    assert.deepEqual(yield* rows(), []);
    assert.strictEqual((yield* decide(offer, "accept").pipe(Effect.flip)).code, "conflict");
    state.revision = offer.revision;
    state.permission = false;
    assert.strictEqual((yield* decide(offer, "accept").pipe(Effect.flip)).code, "conflict");
    state.permission = true;
    state.revision = "e".repeat(64);
    yield* repairs.action({ action: "check", id });
    assert.deepEqual(
      yield* rows(),
      [],
      "Another version needs its own decision, even if it passes",
    );
    state.revision = offer.revision;
    assert.deepEqual(yield* rows(), [], "Checking another version clears the decision");
    yield* checkAndKeep(id);
    assert.deepEqual(yield* rows(), ["suggested"]);
    yield* repairs.action({ action: "dismiss", id });
    assert.deepEqual(yield* rows(), []);
    assert.deepEqual(yield* sql`SELECT * FROM bot_checks`, []);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "shows two separately kept passes once, without combining owners or reviving a decline",
  () =>
    Effect.gen(function* () {
      const { repair, checkAndKeep, state, read, other, decide, rows, launched } = yield* setup;
      const first = yield* repair(jobs[0]!);
      yield* checkAndKeep(first.id);
      yield* checkAndKeep(first.id);
      const [single] = (yield* read()).checks;
      assert.ok(single?.status === "suggested" && !single.priorPass);

      const next = yield* repair(jobs[1]!);
      state.checkedAt = later;
      yield* checkAndKeep(next.id);
      const { checks } = yield* read();
      assert.lengthOf(checks, 1);
      const [offer] = checks;
      assert.ok(offer?.status === "suggested");
      assert.strictEqual(offer.jobId, next.id);
      assert.deepEqual(offer.priorPass, {
        jobId: first.id,
        revision: single.revision,
        baseSha: first.baseSha,
        passedAt: checkedAt,
      });
      assert.deepEqual(yield* rows(other), []);
      assert.strictEqual((yield* decide(single, "accept").pipe(Effect.flip)).code, "conflict");
      yield* decide(offer, "decline");
      yield* checkAndKeep(first.id);
      assert.deepEqual(yield* rows(), ["declined"]);
      assert.deepEqual(launched, []);
    }).pipe(Effect.provide(layer)),
);

it.effect("does not combine passing repairs from different project setups", () =>
  Effect.gen(function* () {
    const { repair, checkAndKeep, state, read, sql } = yield* setup;
    yield* checkAndKeep((yield* repair(jobs[0]!)).id);
    const scripts = [
      { id: "lint", name: "Lint", command: "make lint", icon: "test", runOnWorktreeCreate: false },
    ];
    yield* sql`UPDATE projection_projects SET scripts_json=${JSON.stringify(scripts)} WHERE project_id=${shop}`;
    state.checkedAt = later;
    yield* checkAndKeep((yield* repair(jobs[1]!)).id);
    const { checks } = yield* read();
    assert.lengthOf(checks, 1);
    const [offer] = checks;
    assert.ok(offer?.status === "suggested");
    assert.strictEqual(offer.jobId, jobs[1]);
    assert.isUndefined(offer.priorPass);
  }).pipe(Effect.provide(layer)),
);

it.effect("saves the approved words without the report, and never offers a repeat", () =>
  Effect.gen(function* () {
    const {
      bots,
      repair,
      checkAndKeep,
      make,
      read,
      rows,
      act,
      decide,
      id: botId,
      sql,
      repairs,
    } = yield* setup;
    const { id, origin } = yield* repair(jobs[0]!);
    yield* checkAndKeep(id);
    yield* decide((yield* read()).checks[0]!, "accept");
    const [saved] = (yield* read()).checks;
    assert.ok(saved?.status === "active" && saved.current);
    assert.strictEqual(saved.text, text);
    const [result] = yield* repairs
      .feed(origin)
      .pipe(Stream.runHead, Effect.map(Option.getOrThrow));
    assert.strictEqual(result?.job.phase, "launched", "Saving must not hide the kept result");

    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { stateDir } = yield* ServerConfig;
    const [row] = yield* sql<{ payload: string }>`SELECT payload FROM bot_checks`;
    const note = yield* fs.readFileString(
      path.join(stateDir, "bots", botId, saved.version, "MEMORY.md"),
    );
    for (const secret of [check.text, "Jane", "charged"])
      assert.notInclude(row!.payload + note, secret);

    const repeat = yield* repair(jobs[1]!);
    yield* checkAndKeep(repeat.id);
    assert.deepEqual(yield* rows(), ["active"]);
    yield* act({ action: "forget", version: saved.version });
    const restarted = yield* make;
    const after = yield* restarted
      .feed({ id: botId })
      .pipe(Stream.runHead, Effect.map(Option.getOrThrow));
    assert.deepEqual(
      after.checks.map(({ status }) => status),
      ["archived"],
    );
    yield* act({ action: "restore", version: saved.version });
    assert.deepEqual(yield* rows(), ["active"]);
    assert.strictEqual((yield* bots.get(botId)).revision, 1);
  }).pipe(Effect.provide(layer)),
);

it.effect("refuses an edit between reading the offer and saving its wording", () =>
  Effect.gen(function* () {
    const { state, repair, checkAndKeep, read, decide, bots, id } = yield* setup;
    const job = yield* repair(jobs[0]!);
    yield* checkAndKeep(job.id);
    const offer = (yield* read()).checks[0]!;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = path.join((yield* ServerConfig).stateDir, "bots", id);
    const files = yield* fs.readDirectory(root);
    state.editAfterRead = true;
    const refusal = yield* decide(offer, "accept").pipe(Effect.flip);
    assert.strictEqual(refusal.code, "conflict");
    assert.deepEqual((yield* bots.readLearned(id)).notes, []);
    assert.sameMembers(yield* fs.readDirectory(root), files);
  }).pipe(Effect.provide(layer)),
);

it.effect("respects a rejection, a pause and the bot’s own memory setting", () =>
  Effect.gen(function* () {
    const { bots, repair, checkAndKeep, read, rows, act, decide, id: botId } = yield* setup;
    const { id } = yield* repair(jobs[0]!);
    yield* checkAndKeep(id);
    yield* decide((yield* read()).checks[0]!, "decline");
    yield* checkAndKeep(id);
    const [declined] = (yield* read()).checks;
    assert.ok(declined?.status === "declined");
    assert.lengthOf((yield* read()).checks, 1);
    yield* act({ action: "reconsider", version: declined.version });
    assert.deepEqual(yield* rows(), ["suggested"]);
    yield* act({ action: "pause" });
    assert.deepEqual(yield* rows(), []);
    yield* act({ action: "resume" });
    assert.deepEqual(yield* rows(), ["suggested"]);
    const { id: _id, revision, notes: _notes, ...profile } = yield* bots.get(botId);
    yield* bots.write({
      type: "update",
      id: botId,
      revision,
      profile: { ...profile, memoryMode: "manual" },
    });
    assert.deepInclude(yield* read(), { suggestions: "manual", checks: [] });
  }).pipe(Effect.provide(layer)),
);

it.effect("needs a fresh pass after project commands change, and reuse starts no worker", () =>
  Effect.gen(function* () {
    const { state, repairs, repair, checkAndKeep, read, rows, act, decide, launched, sql } =
      yield* setup;
    const { id } = yield* repair(jobs[0]!);
    const setCommand = (command: string) => {
      const scripts = [
        { id: "test", name: "Test", command, icon: "test", runOnWorktreeCreate: false },
      ];
      return sql`UPDATE projection_projects SET scripts_json=${JSON.stringify(scripts)} WHERE project_id=${shop}`;
    };
    yield* checkAndKeep(id);
    const early = (yield* read()).checks[0]!;
    assert.strictEqual(early.passedIn, "worktree");
    yield* setCommand("make test");
    assert.deepEqual(yield* rows(), [], "A pass under other commands was never approved");
    assert.strictEqual((yield* decide(early, "accept").pipe(Effect.flip)).code, "conflict");
    yield* repairs.action({ action: "check", id });
    assert.deepEqual(yield* rows(), [], "A check cannot renew Keep under changed commands");
    yield* checkAndKeep(id);
    assert.deepEqual(yield* rows(), ["suggested"]);
    assert.strictEqual(
      (yield* decide(early, "accept").pipe(Effect.flip)).code,
      "conflict",
      "An old review cannot approve the new setup on the same kept file",
    );
    yield* decide((yield* read()).checks[0]!, "accept");
    const saved = (yield* read()).checks[0]!;
    assert.ok(saved.status === "active" && saved.current);
    const { version } = saved;
    yield* setCommand("make all");
    assert.deepEqual(yield* rows(), ["active"], "A pass from before the change is not offered");
    assert.deepInclude((yield* read()).checks[0], { current: false });
    const setupId = (yield* read()).checks[0]!.setup!.id;
    assert.notStrictEqual(setupId, saved.setup!.id);
    assert.strictEqual(
      (yield* act({ action: "renew", version, setupId: saved.setup!.id }).pipe(Effect.flip)).code,
      "conflict",
    );
    assert.isFalse((yield* act({ action: "renew", version, setupId })).observation?.passed);
    assert.deepInclude((yield* read()).checks[0], { current: false });
    state.project = true;
    assert.isTrue((yield* act({ action: "check", version })).observation?.passed);
    assert.deepInclude((yield* read()).checks[0], { current: false });
    state.checkedAt = later;
    yield* repairs.action({ action: "check", id });
    assert.deepEqual(yield* rows(), ["active"]);
    yield* checkAndKeep(id);
    assert.deepEqual(
      yield* rows(),
      ["suggested", "active"],
      "Only an explicit Keep can replace it",
    );
    yield* act({ action: "renew", version, setupId });
    assert.deepInclude((yield* read()).checks[0], {
      status: "active",
      current: true,
      passedAt: later,
      passedIn: "project",
      baseSha: "d".repeat(40),
    });
    state.permission = false;
    assert.strictEqual((yield* act({ action: "check", version }).pipe(Effect.flip)).code, "denied");
    assert.deepEqual(launched, []);
  }).pipe(Effect.provide(layer)),
);

it.effect("updates an open client, and keeps a checkout test apart from a file match", () =>
  Effect.gen(function* () {
    const { bots, learned, repair, checkAndKeep, id, checkouts, decide, act } = yield* setup;
    const job = yield* repair(jobs[0]!);
    const now = yield* bots.learnedAccess(id, shop);
    checkouts.push(
      keptCheck({
        kind: "checkout",
        conditions: now!.access,
        test: "1".repeat(64),
        projectId: shop,
        jobId: jobs[1]!,
        baseSha: proposal.baseSha,
        revision: "2".repeat(64),
        passedAt: "2026-12-28T06:00:00.000Z",
      }),
    );
    const inbox = yield* Queue.unbounded<readonly LearnedCheck[]>();
    yield* learned.feed({ id }).pipe(
      Stream.runForEach(({ checks }) => Queue.offer(inbox, checks)),
      Effect.forkScoped,
    );
    assert.lengthOf(yield* Queue.take(inbox), 1);
    yield* checkAndKeep(job.id);
    const offers = yield* Queue.take(inbox);
    assert.deepEqual(
      offers.map(({ kind, check }) => [kind, check !== null]),
      [
        ["file", true],
        ["checkout", false],
      ],
    );
    yield* decide(offers[1]!, "accept");
    const saved = (yield* Queue.take(inbox)).find(({ status }) => status === "active");
    // This fixture's test id is not the one this host runs, as after an upgrade.
    assert.ok(saved?.status === "active" && !saved.current);
    const { version } = saved;
    assert.strictEqual(
      (yield* act({ action: "check", version }).pipe(Effect.flip)).code,
      "unsupported",
    );
  }).pipe(Effect.provide(layer)),
);
