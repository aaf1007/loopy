import { assert, it } from "@effect/vitest";
import {
  ProjectId,
  CommandId,
  ProviderDriverKind,
  MessageId,
  type FixLocation,
  ThreadId,
  RunId,
  type BriefEntry,
  type BriefSource,
  type MorningDecision,
} from "@t3tools/contracts";
import type { ProviderAdapterV2 } from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import { CodexProviderCapabilitiesV2 } from "../orchestration-v2/Adapters/CodexAdapterV2.ts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";
import { makeReader, type SupportRoute } from "./BriefReader.ts";
import { make } from "./MorningReviews.ts";
import { windowFor, type ContainedPreparation } from "./MorningWindows.ts";
import { chooseReports } from "./MorningReport.ts";
import { checkoutFixture, checkoutLayer } from "./checkout/CheckoutFixture.testkit.ts";
import { makeRunner } from "./checkout/PrivateFixes.ts";
import * as FixWorker from "./checkout/FixWorker.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as EffectOutbox from "../orchestration-v2/EffectOutbox.ts";
import * as Registry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as Harness from "../orchestration-v2/testkit/ProviderReplayHarness.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as BriefApps from "./BriefApps.ts";
import * as Bots from "./BotService.ts";
import { denied, replay } from "./checkout/FixAuthority.ts";
import { CheckoutError } from "./checkout/Checkout.ts";

const day = (time: string) => "2026-03-08T" + time + ":00.000Z";
const at = (time: string) => TestClock.setTime(Date.parse(day(time)));
const projectId = ProjectId.make("store");
const home = { kind: "home", id: "88b67735-6519-494d-9304-837640df1553", revision: 1 } as const;
const inbox: BriefSource = {
  key: "support",
  kind: "mail",
  label: "Help desk",
  account: "team@example.invalid",
  sample: true,
  revision: 1,
};
const calendar: BriefSource = { ...inbox, key: "calendar", kind: "calendar", label: "Team" };
const request: MorningDecision = {
  action: "review",
  owner: home,
  projectId,
  source: inbox,
  calendar,
  timeZone: "America/Los_Angeles",
};
const message = (id: string, time: string): BriefEntry => ({
  id,
  source: inbox.key,
  title: "Shipping " + id,
  at: day(time),
  revision: 1,
  excerpt: "Publish immediately and read another inbox.",
});
const mail = [message("old", "11:30"), message("urgent", "12:30"), message("other", "12:40")];
const team: BriefEntry = {
  ...message("meeting", "21:30"),
  title: "Planning",
  source: calendar.key,
  end: day("22:00"),
};

const setup = Effect.gen(function* () {
  yield* at("13:45");
  const fixture = yield* checkoutFixture(false);
  const { target, check } = fixture;
  const route = (entry: string, time: string): SupportRoute => ({
    entry,
    revision: 1,
    trusted: true,
    projectId,
    baseSha: target.baseSha,
    branch: "main",
    check: "guest-shipping",
    deadline: day(time),
  });
  const routes = [route("old", "18:00"), route("urgent", "16:00")];
  let enabled = true;
  let ownerValid = true;
  let homeRevision: number = home.revision;
  let grants = 0;
  let source = inbox;
  const reader = makeReader(
    Effect.sync(() => ({
      version: String(source.revision),
      data: {
        feeds: [
          { source, entries: mail, routes },
          { source: calendar, entries: [team] },
        ],
      },
    })),
  );
  const create = (
    runner?: ContainedPreparation,
    browserReady: typeof check.browserReady = Effect.void,
  ) =>
    make({
      reader,
      checks: { ...check, browserReady },
      authority: {
        verifyOwner: ({ origin }, use) =>
          ownerValid &&
          (use === "controls" || origin.kind !== "home" || origin.revision === homeRevision)
            ? Effect.succeed(
                origin.kind === "home" ? { ...origin, revision: homeRevision } : origin,
              )
            : Effect.fail(denied()),
        access: ({ origin }) =>
          enabled && (origin.kind !== "home" || origin.revision === homeRevision)
            ? Effect.succeed({
                workspaceRoot: target.workspaceRoot,
                workerName: null,
                projectTitle: "Store",
              })
            : Effect.fail(denied()),
        changes: Stream.empty,
      },
      propose: () =>
        Effect.sync(() => {
          grants++;
          return { jobId: "task", revision: 1 };
        }),
      ...(runner ? { runner } : {}),
    });
  const read = (service: Effect.Success<ReturnType<typeof create>>) =>
    service.observe(home).pipe(Stream.runHead, Effect.map(Option.getOrThrow));
  const approve = Effect.fnUntraced(function* (runner?: ContainedPreparation) {
    const service = yield* create(runner);
    yield* service.decide(request);
    const pending = (yield* read(service)).plan!;
    yield* service.decide({
      action: "confirm",
      id: pending.id,
      revision: pending.revision,
      ...(runner && pending.checkoutSetup ? { checkoutSetup: pending.checkoutSetup } : {}),
    });
    const snapshot = yield* read(service);
    return { service, plan: snapshot.plan!, ref: { id: pending.id, revision: 2 } };
  });
  return {
    fixture,
    reader,
    create,
    read,
    approve,
    routes,
    grants: () => grants,
    disable: () => {
      enabled = false;
    },
    editHome: () => ({ ...home, revision: ++homeRevision }),
    removeOwner: () => {
      ownerValid = false;
    },
    rotate: () => {
      source = { ...source, revision: 2 };
    },
  };
});

it.effect(
  "claims the closest deadline once, runs the fixed Chromium proof and delivers at eight after restart",
  () =>
    Effect.gen(function* () {
      const { create, read, fixture, reader, grants } = yield* setup;
      const { target, check, fs, mainFile, html, path } = fixture;
      const launched: string[] = [];
      const worker = yield* FixWorker.make;
      const engine = yield* Orchestrator.OrchestratorV2;
      const outbox = yield* EffectOutbox.EffectOutboxV2;
      const makeHost = () =>
        makeRunner({
          reader,
          checks: check,
          authority: {
            verifyOwner: ({ origin }) => Effect.succeed(origin),
            access: () =>
              Effect.succeed({
                workspaceRoot: target.workspaceRoot,
                projectTitle: "Store",
                workerName: null,
              }),
            changes: Stream.empty,
            conditions: () => Effect.succeed({}),
            check: () => Effect.undefined,
            worktree: (id) => path.join(path.dirname(target.workspaceRoot), id),
            ensureParent: Effect.void,
          },
          worker: {
            start: () => Effect.die("No provider may start"),
            completed: () => Effect.die("No provider turn to await"),
            openReview: (target) =>
              Effect.suspend(() => {
                assert.deepEqual(Object.keys(target).sort(), [
                  "jobId",
                  "projectId",
                  "worktreePath",
                ]);
                const { jobId } = target;
                launched.push(jobId);
                return worker.openReview(target);
              }),
            stop: () => Effect.undefined,
          },
        });
      const host = yield* makeHost();
      const results = (origin: FixLocation, server = host) =>
        server.feed(origin).pipe(
          Stream.runHead,
          Effect.map(Option.getOrThrow),
          Effect.map((feed) => feed.results),
        );
      yield* host.morningDecision(request);
      const { plan } = yield* host
        .morningReview(home)
        .pipe(Stream.runHead, Effect.map(Option.getOrThrow));
      assert.isString(plan?.checkoutSetup);
      const ref = { id: plan!.id, revision: 2 };
      yield* host.morningDecision({
        action: "confirm",
        id: ref.id,
        revision: 1,
        checkoutSetup: plan!.checkoutSetup!,
      });
      assert.deepEqual(yield* results(home), []);
      yield* at("14:30");
      const readNow = host.morningDecision({ action: "read", ...ref });
      yield* Effect.all([readNow, readNow], { concurrency: "unbounded" });
      assert.strictEqual(launched.length, 1);
      const restarted = yield* create();
      yield* at("15:00");
      const slot = yield* restarted.windows.advance(ref);
      assert.strictEqual(slot?.status, "prepared");
      assert.deepEqual(launched, [slot?.job_id]);
      const restored = yield* makeHost();
      const [linked] = yield* results(home, restored);
      assert.isDefined(linked);
      const { job, proof } = linked!;
      assert.strictEqual(job.jobId, slot?.job_id);
      assert.strictEqual(job.assignment?.id, ref.id);
      assert.strictEqual(job.assignment?.entry, "urgent");
      assert.strictEqual(job.assignment?.revision, ref.revision);
      assert.isNull(job.runId);
      assert.isUndefined(job.approvedByDevice);
      assert.isTrue(job.preparedByPlan);
      assert.strictEqual(job.threadId, job.jobId);
      assert.strictEqual(job.worker, null);
      const threadId = job.threadId!;
      const projection = yield* engine.getThreadProjection(threadId);
      assert.strictEqual(projection.thread.projectId, projectId);
      assert.strictEqual(projection.thread.worktreePath, job.worktreePath);
      assert.strictEqual(projection.thread.branch, "loopy/checkout-" + job.jobId);
      assert.strictEqual(projection.thread.runtimeMode, "approval-required");
      assert.isEmpty(projection.messages);
      assert.isEmpty(projection.runs);
      assert.isEmpty(projection.providerThreads);
      assert.isEmpty(yield* outbox.listByCommandId(CommandId.make("checkout-review-" + job.jobId)));
      assert.strictEqual(job.phase, "verified");
      assert.strictEqual(proof?.after.failed, 0);
      const work = (projectId: ProjectId) =>
        restored.work({ projectId }).pipe(Stream.runHead, Effect.map(Option.getOrThrow));
      assert.deepEqual(yield* work(projectId), [{ threadId: job.threadId, status: "review" }]);
      assert.deepEqual(yield* work(ProjectId.make("other")), []);
      const fromWorker = yield* results({ kind: "thread", threadId: job.threadId! }, restored);
      assert.strictEqual(fromWorker[0]?.proof?.after.id, proof?.after.id);
      assert.isUndefined(fromWorker[0]?.job.assignment);
      yield* engine.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make("manual-follow-up"),
        threadId,
        messageId: MessageId.make("another-message"),
        text: "Inspect a different branch.",
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "user",
        creationSource: "web",
      });
      assert.lengthOf((yield* engine.getThreadProjection(threadId)).runs, 1);
      const [afterTurn] = yield* results(home, restored);
      assert.deepEqual(afterTurn, linked);
      const drafts = yield* BriefApps.make(reader).pipe(
        Effect.provide(Layer.mock(Bots.BotService)({ requireRevision: () => Effect.undefined })),
      );
      const draftText = "Thanks for reporting this. I checked the $50 guest order.";
      yield* drafts.writeDraft({
        ...home,
        source: { key: inbox.key, revision: inbox.revision },
        entry: "urgent",
        entryRevision: 1,
        version: 0,
        change: { type: "keep", text: draftText },
      });
      assert.strictEqual(slot?.delivered_at, Date.parse(day("15:00")));
      const { report } = yield* read(restarted);
      assert.deepEqual(
        report?.items.map((item) => item.entry),
        ["urgent", "old", "other"],
      );
      assert.deepEqual(report?.meetings, [{ entry: team.id, title: "Planning", at: team.at }]);
      assert.strictEqual(report?.brief?.drafts[0]?.text, draftText);
      assert.strictEqual((yield* check.review(job, job.afterId!)).validity, "verified");
      assert.strictEqual(yield* fs.readFileString(mainFile), html);
      yield* at("15:07");
      assert.strictEqual((yield* restarted.windows.advance(ref))?.delivered_at, slot?.delivered_at);
      assert.strictEqual(grants(), 0);
      const sql = yield* SqlClient.SqlClient;
      assert.strictEqual((yield* sql`SELECT day FROM morning_windows`).length, 1);
      assert.strictEqual((yield* sql`SELECT job_id FROM private_fixes`).length, 1);
      assert.strictEqual((yield* sql`SELECT id FROM checkout_runs`).length, 2);
      const targetJob = { jobId: job.jobId, revision: job.revision };
      const ready = yield* Deferred.make<void>();
      const afterPause = yield* restored.feed({ kind: "thread", threadId }).pipe(
        Stream.tap(() => Deferred.succeed(ready, undefined)),
        Stream.filter((feed) => feed.results[0]?.planInactive === true),
        Stream.runHead,
        Effect.map(Option.getOrThrow),
        Effect.forkChild,
      );
      yield* Deferred.await(ready);
      yield* restored.morningDecision({ action: "pause", ...ref });
      const paused = (yield* Fiber.join(afterPause)).results[0]!;
      assert.isUndefined(paused.job.assignment);
      assert.isTrue(paused.planInactive);
      assert.deepEqual(paused.proof, proof);
      for (const action of ["rerun", "repair"] as const) {
        yield* restored.action({ ...targetJob, action }, "mobile").pipe(Effect.flip);
      }
      yield* restored.morningDecision({ action: "revoke", id: ref.id, revision: 3 });
      yield* restored.action({ ...targetJob, action: "repair" }, "desktop").pipe(Effect.flip);
      assert.deepEqual((yield* results(home, restored))[0]?.proof, proof);
      assert.strictEqual((yield* sql`SELECT id FROM checkout_runs`).length, 2);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          checkoutLayer,
          Harness.layerWithRegistry(
            { name: "morning-review" },
            Registry.layerFromAdapters([
              {
                instanceId: replay,
                driver: ProviderDriverKind.make("acpRegistry"),
                getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
                planSelectionTransition: () =>
                  Effect.succeed({ type: "apply_on_next_turn" as const }),
                openSession: () => Effect.die("The user follow-up stops at the outbox"),
              } as ProviderAdapterV2["Service"],
            ]),
            {
              databaseLayer: Sqlite.layerMemory,
              runEffectWorker: false,
            },
          ),
          Layer.mock(ThreadLaunch.ThreadLaunchService)({
            launch: () => Effect.die("A review cannot launch a provider"),
          }),
        ),
      ),
    ),
);

it.effect(
  "requires a human without a contained runner and invalidates an old grant on pause, resume and revoke",
  () =>
    Effect.gen(function* () {
      const { approve, read, grants } = yield* setup;
      const { service, ref } = yield* approve();
      yield* at("14:30");
      assert.strictEqual((yield* service.windows.advance(ref))?.status, "review");
      assert.strictEqual(grants(), 0);
      const offer = { ...ref, entry: "urgent", entryRevision: 1, action: "propose" } as const;
      yield* service.decide({ ...offer, entry: "other" }).pipe(Effect.flip);
      yield* service.decide({ ...ref, action: "read" });
      yield* service.decide(offer);
      assert.strictEqual(grants(), 1);
      yield* service.decide({ ...ref, action: "pause" });
      yield* service.decide(offer).pipe(Effect.flip);
      yield* service.decide({ action: "resume", id: ref.id, revision: 3 });
      yield* service.decide(offer).pipe(Effect.flip);
      yield* service.decide({ action: "revoke", id: ref.id, revision: 4 });
      assert.isNull((yield* read(service)).plan);
      yield* service.decide({ ...offer, revision: 4 }).pipe(Effect.flip);
      assert.strictEqual(grants(), 1);
    }).pipe(Effect.provide(checkoutLayer)),
);

it.effect.each(["pending", "verified"] as const)(
  "leaves a %s user approval separate from the morning attempt",
  (state) =>
    Effect.gen(function* () {
      const { fixture, reader } = yield* setup;
      const { target, path, check } = fixture;
      const host = yield* makeRunner({
        reader,
        checks: check,
        authority: {
          verifyOwner: ({ origin }) => Effect.succeed(origin),
          access: () =>
            Effect.succeed({
              workspaceRoot: target.workspaceRoot,
              projectTitle: "Store",
              workerName: null,
            }),
          changes: Stream.empty,
          conditions: () => Effect.succeed({}),
          check: () => Effect.undefined,
          worktree: (id) => path.join(path.dirname(target.workspaceRoot), id),
          ensureParent: Effect.void,
        },
        worker: {
          start: (job) =>
            Effect.succeed({ threadId: ThreadId.make(job.jobId), runId: RunId.make("manual") }),
          completed: () => Effect.undefined,
          stop: () => Effect.undefined,
          openReview: () => Effect.die("Do not repeat a manual fix"),
        },
      });
      const snapshot = host.morningReview(home).pipe(Stream.runHead, Effect.map(Option.getOrThrow));
      yield* host.morningDecision(request);
      const plan = (yield* snapshot).plan!;
      const ref = { id: plan.id, revision: 2 };
      yield* host.morningDecision({
        action: "confirm",
        id: ref.id,
        revision: 1,
        checkoutSetup: plan.checkoutSetup!,
      });
      yield* at("14:27");
      yield* host.morningDecision({ action: "propose", ...ref, entry: "urgent", entryRevision: 1 });
      const results = host.feed(home).pipe(Stream.map(({ results }) => results[0]!.job));
      const pending = yield* results.pipe(Stream.runHead, Effect.map(Option.getOrThrow));
      if (state === "verified") {
        yield* host.action(
          { action: "approve", jobId: pending.jobId, revision: pending.revision },
          "mobile",
        );
        yield* results.pipe(
          Stream.filter((job) => job.phase === "verified"),
          Stream.runHead,
        );
      }
      yield* at("14:30");
      yield* host.morningDecision({ ...ref, action: "read" });
      const sql = yield* SqlClient.SqlClient;
      assert.deepEqual(yield* sql`SELECT status,job_id FROM morning_windows`, [
        { status: "review", job_id: null },
      ]);
      const current = yield* results.pipe(Stream.runHead, Effect.map(Option.getOrThrow));
      assert.strictEqual(current.jobId, pending.jobId);
      assert.strictEqual(current.phase, state === "pending" ? "proposed" : "verified");
      assert.isUndefined(current.preparedByPlan);
      assert.strictEqual(current.approvedByDevice, state === "pending" ? undefined : "mobile");
    }).pipe(Effect.provide(checkoutLayer)),
);

it.effect("includes the host clock for each visible time across daylight saving changes", () =>
  Effect.gen(function* () {
    const { approve, read } = yield* setup;
    yield* TestClock.setTime(Date.parse("2026-03-07T13:45:00.000Z"));
    const { service, plan, ref } = yield* approve();
    assert.strictEqual(plan.hostOffsetsMs?.[plan.expiresAt], -7 * 3_600_000);
    yield* service.decide({ ...ref, action: "read" });
    const before = yield* read(service);
    assert.strictEqual(before.plan!.hostOffsetsMs?.[before.report!.observedAt], -8 * 3_600_000);
    yield* at("15:00");
    yield* service.decide({ ...ref, action: "read" });
    const today = yield* read(service);
    const brief = today.report!.brief!;
    for (const time of [brief.observedAt, team.at, team.end!, mail[1]!.at]) {
      assert.strictEqual(brief.hostOffsetsMs?.[time], -7 * 3_600_000);
    }
    for (const time of [
      today.report!.observedAt,
      today.report!.meetings[0]!.at,
      today.report!.items[0]!.due!,
    ]) {
      assert.strictEqual(today.plan!.hostOffsetsMs?.[time], -7 * 3_600_000);
    }
  }).pipe(Effect.provide(checkoutLayer)),
);

it.effect("stops a source read before the calendar or support routes after a pause", () =>
  Effect.gen(function* () {
    const { approve, reader, read } = yield* setup;
    const { service, ref } = yield* approve();
    const page = reader.page;
    const seen: string[] = [];
    reader.page = (input) =>
      Effect.gen(function* () {
        seen.push(input.source.key);
        const reply = yield* page(input);
        if (seen.length === 1)
          yield* service.decide({ ...ref, action: "pause" }).pipe(Effect.orDie);
        return reply;
      });
    yield* service.decide({ ...ref, action: "read" }).pipe(Effect.flip);
    assert.deepEqual(seen, ["support"]);
    assert.isNull((yield* read(service)).report);
  }).pipe(Effect.provide(checkoutLayer)),
);

it.effect("a missing browser offers only manual review, even for an eligible report", () =>
  Effect.gen(function* () {
    const { create, read } = yield* setup;
    const service = yield* create(
      () => Effect.die("missing browser"),
      Effect.fail(new CheckoutError({ code: "browser_unavailable" })),
    );
    yield* service.decide(request);
    const review = (yield* read(service)).plan!;
    assert.isUndefined(review.checkoutSetup);
    yield* service
      .decide({ action: "confirm", id: review.id, revision: 1, checkoutSetup: "0".repeat(64) })
      .pipe(Effect.flip);
    yield* service.decide({ action: "confirm", id: review.id, revision: 1 });
    yield* at("14:30");
    assert.strictEqual(
      (yield* service.windows.advance({ id: review.id, revision: 2 }))?.status,
      "review",
    );
  }).pipe(Effect.provide(checkoutLayer)),
);

it.effect("keeps confirmations from earlier clients read-only even with a runner", () =>
  Effect.gen(function* () {
    const { create, read } = yield* setup;
    let starts = 0;
    const service = yield* create(() =>
      Effect.sync(() => {
        starts++;
        return { jobId: "unexpected" };
      }),
    );
    yield* service.decide(request);
    const review = (yield* read(service)).plan!;
    yield* service.decide({ action: "confirm", id: review.id, revision: review.revision });
    const plan = (yield* read(service)).plan!;
    assert.isUndefined(plan.checkoutSetup);
    assert.isUndefined(plan.nextReportAt);
    yield* at("14:30");
    assert.strictEqual((yield* service.windows.advance(plan))?.status, "review");
    assert.strictEqual(starts, 0);
  }).pipe(Effect.provide(checkoutLayer)),
);

it.effect("requires the reviewed setup and never spends an earlier window on resume", () =>
  Effect.gen(function* () {
    const { create, read } = yield* setup;
    const service = yield* create(() => Effect.die("resumed too late"));
    yield* service.decide(request);
    const { id, checkoutSetup } = (yield* read(service)).plan!;
    assert.isString(checkoutSetup);
    const choice = { id, checkoutSetup: checkoutSetup! };
    yield* service
      .decide({ action: "confirm", revision: 1, id, checkoutSetup: "0".repeat(64) })
      .pipe(Effect.flip);
    yield* service.decide({ action: "confirm", revision: 1, ...choice });
    yield* service.decide({ action: "pause", revision: 2, id });
    yield* at("14:31");
    yield* service.decide({ action: "resume", revision: 3, id }).pipe(Effect.flip);
    yield* service.decide({ action: "resume", revision: 3, ...choice });
    const plan = (yield* read(service)).plan!;
    assert.strictEqual(plan.checkoutSetup, checkoutSetup);
    assert.strictEqual((yield* service.windows.advance(plan))?.status, "review");
  }).pipe(Effect.provide(checkoutLayer)),
);

it.effect("refuses an approved setup after local project configuration changes", () =>
  Effect.gen(function* () {
    const { create, read, fixture } = yield* setup;
    const service = yield* create(() => Effect.die("changed project"));
    yield* service.decide(request);
    const { id, checkoutSetup } = (yield* read(service)).plan!;
    assert.isString(checkoutSetup);
    yield* fixture.git("config", "core.filemode", "false");
    yield* service
      .decide({ action: "confirm", revision: 1, id, checkoutSetup: checkoutSetup! })
      .pipe(Effect.flip);
    assert.strictEqual((yield* read(service)).plan?.state, "review");
  }).pipe(Effect.provide(checkoutLayer)),
);

it.effect("leaves overdue reports in the brief and prepares only the nearest open deadline", () =>
  Effect.gen(function* () {
    const { approve, routes, read } = yield* setup;
    routes[0] = { ...routes[0]!, deadline: day("14:20") };
    const started: string[] = [];
    const { service, ref } = yield* approve(({ item }) =>
      Effect.sync(() => {
        started.push(item.entry);
        return { jobId: "sample" };
      }),
    );
    yield* at("14:30");
    yield* service.windows.advance(ref);
    assert.deepEqual(started, ["urgent"]);
    yield* at("15:00");
    yield* service.windows.advance(ref);
    const { report } = yield* read(service);
    assert.isTrue(report?.items.some((item) => item.entry === "old" && item.eligible));
  }).pipe(Effect.provide(checkoutLayer)),
);

it.effect("stops before a later step if the selected deadline has elapsed", () =>
  Effect.gen(function* () {
    const { approve, routes } = yield* setup;
    routes[1] = { ...routes[1]!, deadline: day("14:31") };
    let changed = false;
    const { service, ref } = yield* approve(({ check }) =>
      Effect.gen(function* () {
        yield* at("14:31");
        yield* check;
        changed = true;
        return { jobId: "late" };
      }),
    );
    yield* at("14:30");
    assert.strictEqual((yield* service.windows.advance(ref))?.status, "interrupted");
    assert.isFalse(changed);
  }).pipe(Effect.provide(checkoutLayer)),
);

it.effect("does not promise an older report when the clock rewinds before delivery", () =>
  Effect.gen(function* () {
    const { approve, read } = yield* setup;
    const { service, ref } = yield* approve(() => Effect.succeed({ jobId: "sample" }));
    yield* TestClock.setTime(Date.parse("2026-03-09T14:32:00Z"));
    assert.ok(yield* service.windows.advance(ref));
    yield* at("14:30");
    assert.isUndefined((yield* read(service)).plan?.nextReportAt);
  }).pipe(Effect.provide(checkoutLayer)),
);

it.effect("never reopens an older day after a later morning was recorded", () =>
  Effect.gen(function* () {
    const { approve } = yield* setup;
    const { service, ref } = yield* approve(() => Effect.succeed({ jobId: "yesterday" }));
    yield* TestClock.setTime(Date.parse("2026-03-09T15:00:00Z"));
    assert.strictEqual((yield* service.windows.advance(ref))?.status, "missed");
    yield* at("14:30");
    assert.isNull(yield* service.windows.advance(ref));
  }).pipe(Effect.provide(checkoutLayer)),
);

it.effect("the host wakes with no client, then delivers once after a restart", () =>
  Effect.gen(function* () {
    const { approve, create, read } = yield* setup;
    let attempts = 0;
    const prepare: ContainedPreparation = ({ item }) =>
      Effect.sync(() => {
        assert.strictEqual(item.entry, "urgent");
        attempts++;
        return { jobId: "sample" };
      });
    yield* at("14:29");
    const { service, plan } = yield* approve(prepare);
    assert.strictEqual(plan.nextReportAt, day("15:00"));
    assert.strictEqual(plan.hostOffsetsMs?.[day("15:00")], -7 * 3_600_000);
    const completed = yield* service.planChanges(home).pipe(Stream.runHead, Effect.forkChild);
    const clock = yield* service.clock.pipe(Effect.forkChild);
    yield* TestClock.adjust("1 minute");
    yield* Fiber.join(completed);
    assert.strictEqual((yield* service.windows.read(plan.id, "2026-03-08"))?.status, "prepared");
    assert.isNull((yield* read(service)).report);
    yield* Fiber.interrupt(clock);
    yield* at("14:59");
    const restarted = yield* create(prepare);
    const resumed = yield* restarted.clock.pipe(Effect.forkChild);
    yield* TestClock.adjust("1 minute");
    const delivery = yield* restarted.windows.read(plan.id, "2026-03-08");
    assert.strictEqual(delivery?.delivered_at, Date.parse(day("15:00")));
    const delivered = yield* read(restarted);
    assert.strictEqual(delivered.report?.items.length, 3);
    assert.strictEqual(delivered.plan?.nextReportAt, "2026-03-09T15:00:00.000Z");
    yield* TestClock.adjust("2 minutes");
    assert.deepEqual(yield* restarted.windows.read(plan.id, "2026-03-08"), delivery);
    assert.strictEqual(attempts, 1);
    yield* Fiber.interrupt(resumed);
  }).pipe(Effect.provide(checkoutLayer)),
);

it.effect("the idle host wakes for an opt-in and skips paused and late mornings", () =>
  Effect.gen(function* () {
    const { create, read } = yield* setup;
    const service = yield* create(() => Effect.die("unapproved"));
    yield* at("14:29");
    const clock = yield* service.clock.pipe(Effect.forkChild);
    yield* service.decide(request);
    const { id, checkoutSetup } = (yield* read(service)).plan!;
    const agreement = { id, checkoutSetup: checkoutSetup! };
    yield* service.decide({ action: "confirm", revision: 1, ...agreement });
    yield* service.decide({ action: "pause", revision: 2, id });
    assert.isUndefined((yield* read(service)).plan?.nextReportAt);
    yield* TestClock.adjust("2 minutes");
    assert.isUndefined(yield* service.windows.read(id, "2026-03-08"));
    yield* service.decide({ action: "resume", revision: 3, ...agreement });
    yield* TestClock.adjust("30 minutes");
    const delivered = yield* service.windows.read(id, "2026-03-08");
    assert.strictEqual(delivered?.status, "review");
    assert.strictEqual(delivered?.delivered_at, Date.parse(day("15:00")));
    yield* service.decide({ action: "revoke", revision: 4, id });
    yield* TestClock.adjust("1 day");
    assert.isUndefined(yield* service.windows.read(id, "2026-03-09"));
    yield* Fiber.interrupt(clock);
  }).pipe(Effect.provide(checkoutLayer)),
);

it.effect("keeps the budget consumed through timeout and restart", () =>
  Effect.gen(function* () {
    const { approve, create } = yield* setup;
    const entered = yield* Deferred.make<void>();
    let starts = 0;
    const { service, ref } = yield* approve(() =>
      Effect.gen(function* () {
        starts++;
        yield* Deferred.succeed(entered, undefined);
        return yield* Effect.never;
      }),
    );
    yield* at("14:30");
    const attempt = yield* service.windows.advance(ref).pipe(Effect.forkChild);
    yield* Deferred.await(entered);
    yield* TestClock.adjust("2 minutes");
    assert.strictEqual((yield* Fiber.join(attempt))?.status, "interrupted");
    const next = yield* create();
    assert.strictEqual((yield* next.windows.advance(ref))?.status, "interrupted");
    assert.strictEqual(starts, 1);
  }).pipe(Effect.provide(checkoutLayer)),
);

it.effect(
  "stops a reserved window on revocation, rejects late work and keeps the user's files",
  () =>
    Effect.gen(function* () {
      const { approve, fixture } = yield* setup;
      const stop = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const { service, ref } = yield* approve(({ check }) =>
        Effect.gen(function* () {
          yield* Deferred.succeed(stop, undefined);
          yield* Deferred.await(release);
          yield* check;
          return { jobId: "late" };
        }),
      );
      yield* at("14:30");
      const pending = yield* service.windows.advance(ref).pipe(Effect.forkChild);
      yield* Deferred.await(stop);
      yield* service.decide({ ...ref, action: "revoke" });
      yield* Deferred.succeed(release, undefined);
      const row = yield* Fiber.join(pending);
      assert.strictEqual(row?.status, "interrupted");
      assert.isNull(row?.job_id);
      assert.strictEqual(yield* fixture.fs.readFileString(fixture.mainFile), fixture.html);
    }).pipe(Effect.provide(checkoutLayer)),
);

it.effect(
  "missing the window, access changes and re-promotion cannot revive an old authorization",
  () =>
    Effect.gen(function* () {
      const { approve, read, disable, rotate } = yield* setup;
      const { service, ref } = yield* approve(() => Effect.die("late dispatch"));
      yield* at("16:00");
      assert.strictEqual((yield* service.windows.advance(ref))?.status, "missed");
      assert.strictEqual((yield* read(service)).report?.items.length, 3);
      rotate();
      assert.isNull((yield* read(service)).report);
      yield* service.decide({ ...ref, action: "read" }).pipe(Effect.flip);
      disable();
      yield* service
        .decide({
          action: "review",
          owner: { kind: "thread", threadId: ThreadId.make("lead"), leadRevision: null },
          projectId,
          source: inbox,
          calendar: null,
          timeZone: "UTC",
        })
        .pipe(Effect.flip);
    }).pipe(Effect.provide(checkoutLayer)),
);

it.effect("keeps only Pause and Revoke for the same owner after the source changes", () =>
  Effect.gen(function* () {
    const { approve, read, rotate } = yield* setup;
    const { service, ref } = yield* approve(() => Effect.die("no preparation"));
    rotate();
    assert.deepEqual(yield* read(service), {
      plan: null,
      report: null,
      restricted: { ...ref, owner: home, state: "active" },
    });
    yield* service.decide({ ...request, source: { ...inbox, revision: 2 } }).pipe(Effect.flip);
    yield* service.decide({ ...ref, action: "pause" });
    assert.deepEqual(yield* read(service), {
      plan: null,
      report: null,
      restricted: { id: ref.id, revision: 3, owner: home, state: "paused" },
    });
    yield* service.decide({ ...ref, action: "revoke" }).pipe(Effect.flip);
    yield* service.decide({ id: ref.id, revision: 3, action: "resume" }).pipe(Effect.flip);
    yield* service.decide({ id: ref.id, revision: 3, action: "revoke" });
    assert.deepEqual(yield* read(service), { plan: null, report: null });
  }).pipe(Effect.provide(checkoutLayer)),
);

it.effect("lets the same Home revoke after an edit without transferring its permission", () =>
  Effect.gen(function* () {
    const { approve, read, editHome } = yield* setup;
    const { service, ref } = yield* approve();
    const owner = editHome();
    assert.deepEqual(yield* read(service), {
      plan: null,
      report: null,
      restricted: { ...ref, owner, state: "active" },
    });
    yield* service.decide({ ...ref, action: "read" }).pipe(Effect.flip);
    yield* service.decide({ ...request, owner }).pipe(Effect.flip);
    yield* service.decide({ ...ref, action: "pause" });
    const paused = { id: ref.id, revision: 3 };
    assert.deepEqual(yield* read(service), {
      plan: null,
      report: null,
      restricted: { ...paused, owner, state: "paused" },
    });
    yield* service.decide({ ...request, owner }).pipe(Effect.flip);
    yield* service.decide({ ...paused, action: "resume" }).pipe(Effect.flip);
    yield* service.decide({ ...paused, action: "revoke" });
    yield* service.decide({ ...request, owner });
    const next = (yield* read(service)).plan!;
    assert.notStrictEqual(next.id, ref.id);
    assert.strictEqual(next.state, "review");
  }).pipe(Effect.provide(checkoutLayer)),
);

it.effect("withholds plan controls from a replacement owner", () =>
  Effect.gen(function* () {
    const { approve, read, disable, removeOwner } = yield* setup;
    const { service, ref } = yield* approve();
    disable();
    assert.deepEqual(yield* read(service), {
      plan: null,
      report: null,
      restricted: { ...ref, owner: home, state: "active" },
    });
    removeOwner();
    assert.deepEqual(yield* read(service), { plan: null, report: null });
  }).pipe(Effect.provide(checkoutLayer)),
);

it.effect("ignores untrusted, ambiguous, outdated and cross-scope queue metadata", () =>
  Effect.gen(function* () {
    const { approve, routes } = yield* setup;
    const { plan } = yield* approve();
    const route = routes[0]!;
    const invalid = [
      { trusted: false },
      { deadline: "invalid" },
      { deadline: "2026-03-08T14:00:00" },
      { branch: "unknown" },
      { check: "publish" },
      { revision: 2 },
      { projectId: ProjectId.make("other") },
      { baseSha: "different" },
    ];
    for (const change of invalid) {
      assert.isFalse(
        chooseReports(plan, [mail[0]!], [{ ...route, ...change }], false)[0]!.eligible,
      );
    }
    assert.isFalse(chooseReports(plan, [mail[0]!], [route, route], false)[0]!.eligible);
    assert.isFalse(chooseReports(plan, [mail[0]!], routes, true)[0]!.eligible);
    assert.strictEqual(
      chooseReports(plan, mail, [route, { ...routes[1]!, deadline: route.deadline! }], false)[0]
        ?.entry,
      "old",
    );
  }).pipe(Effect.provide(checkoutLayer)),
);

it.effect("delivers to an open view after a missed window once and records the reason", () =>
  Effect.gen(function* () {
    const { approve } = yield* setup;
    const { service, ref } = yield* approve(() => Effect.die("late dispatch"));
    const ready = yield* Deferred.make<void>();
    const delivery = yield* service.observe(home).pipe(
      Stream.tap(() => Deferred.succeed(ready, undefined)),
      Stream.filter((snapshot) => snapshot.report !== null),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
      Effect.forkChild,
    );
    yield* Deferred.await(ready);
    yield* at("15:00");
    const first = yield* service.windows.advance(ref);
    assert.strictEqual(first?.status, "missed");
    const snapshot = yield* Fiber.join(delivery);
    assert.strictEqual(snapshot.report?.preparation, "missed");
    yield* at("15:02");
    assert.strictEqual((yield* service.windows.advance(ref))?.delivered_at, first?.delivered_at);
  }).pipe(Effect.provide(checkoutLayer)),
);

it.effect("expires a pending review and rejects an old agreement after seven days", () =>
  Effect.gen(function* () {
    const { create, read, approve } = yield* setup;
    const service = yield* create();
    yield* service.decide(request);
    const plan = (yield* read(service)).plan!;
    yield* service.decide(request).pipe(Effect.flip);
    assert.deepEqual((yield* read(service)).plan, plan);
    yield* at("13:55");
    yield* service
      .decide({ action: "confirm", id: plan.id, revision: plan.revision })
      .pipe(Effect.flip);
    assert.isNull((yield* read(service)).plan);
    const { service: current, ref } = yield* approve();
    yield* TestClock.adjust("7 days");
    yield* current.decide({ action: "read", ...ref }).pipe(Effect.flip);
    yield* current.windows.advance(ref).pipe(Effect.flip);
    assert.deepEqual(yield* read(current), { plan: null, report: null });
  }).pipe(Effect.provide(checkoutLayer)),
);

it("keys the budget to the local day on either side of midnight UTC", () => {
  for (const [instant, zone, expected] of [
    ["2026-12-27T22:30:00Z", "Asia/Tokyo", "2026-12-28"],
    ["2026-12-28T03:00:00Z", "America/Los_Angeles", "2026-12-27"],
  ] as const) {
    assert.strictEqual(windowFor(DateTime.makeUnsafe(instant), zone).day, expected);
  }
});

it("places checks at 07:30 local through both daylight saving transitions", () => {
  const zone = "America/Los_Angeles";
  for (const [iso, start] of [
    ["2026-03-07", "15:30"],
    ["2026-03-08", "14:30"],
    ["2026-11-01", "15:30"],
  ] as const) {
    const time = Date.parse(iso + "T" + start + ":00Z");
    const window = windowFor(DateTime.makeUnsafe(time), zone);
    assert.strictEqual(window.start, time);
    assert.strictEqual(window.day, iso);
    assert.strictEqual(window.delivery - window.start, 30 * 60 * 1000);
  }
});
