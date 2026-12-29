import { assert, it } from "@effect/vitest";
import {
  ProjectId,
  clientRpcRequiredScopes,
  WS_METHODS,
  type BotDirectory,
  fixRunning,
  ThreadId,
  RunId,
  type FixAction,
  type FixJob,
  type FixLocation,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as Queue from "effect/Queue";
import * as TestClock from "effect/testing/TestClock";
import { makeReader } from "../BriefReader.ts";
import { CheckoutError, original, corrected } from "./Checkout.ts";
import { checkoutFixture, checkoutLayer } from "./CheckoutFixture.testkit.ts";
import { denied, unsupported } from "./FixAuthority.ts";
import { makeRunner, unavailableService } from "./PrivateFixes.ts";

const origin = { kind: "thread", threadId: ThreadId.make("lead"), leadRevision: 1 } as const;
const request: Extract<FixAction, { action: "propose" }> = {
  action: "propose",
  origin,
  access: "repair",
  guest: true,
  source: "text",
  projectId: ProjectId.make("store"),
  worker: null,
};
const setup = Effect.gen(function* () {
  const { target, fs, path, check, git, html } = yield* checkoutFixture(false);
  const launched = yield* Deferred.make<void>();
  const finish = yield* Deferred.make<void>();
  const received: FixJob[] = [];
  const access = {
    lead: true,
    worker: true,
    provider: true,
    browser: true,
    stop: true,
    readiness: Effect.void,
    loseAccessOnEdit: false,
  };
  const worktree = (id: string) => path.join(path.dirname(target.workspaceRoot), id);
  const hosted = yield* makeRunner({
    checks: {
      ...check,
      repair: (job, baselineId, authorize) =>
        Effect.suspend(() => {
          if (access.loseAccessOnEdit) access.lead = false;
          return check.repair(job, baselineId, authorize);
        }),
      tryCase: (job, afterId, subtotal) =>
        access.browser
          ? check.tryCase(job, afterId, subtotal)
          : Effect.fail(new CheckoutError({ code: "browser_unavailable" })),
      browserReady: Effect.suspend(() =>
        access.browser
          ? access.readiness
          : Effect.fail(new CheckoutError({ code: "browser_unavailable" })),
      ),
    },
    reader: makeReader(Effect.succeed(null)),
    authority: {
      verifyOwner: ({ origin }) => Effect.succeed(origin),
      worktree,
      changes: Stream.empty,
      conditions: () => Effect.succeed({ conditions: "c".repeat(64) }),
      ensureParent: Effect.void,
      access: () =>
        Effect.succeed({
          workspaceRoot: target.workspaceRoot,
          workerName: null,
          projectTitle: "Store",
        }),
      check: (job, use) =>
        Effect.gen(function* () {
          if (job.worker && !access.worker) return yield* denied();
          if ((use === "launch" || (access.loseAccessOnEdit && use === "continue")) && !access.lead)
            return yield* denied();
          if (use !== "view" && !access.provider) return yield* unsupported();
        }),
    },
    worker: {
      start: (job) =>
        Effect.sync(() => {
          received.push(job);
          return { threadId: ThreadId.make(job.jobId), runId: RunId.make("run-" + job.jobId) };
        }),
      completed: () =>
        Deferred.succeed(launched, undefined).pipe(
          Effect.andThen(Deferred.await(finish)),
          Effect.as(undefined),
        ),
      stop: () => (access.stop ? Effect.undefined : Effect.fail(denied())),
    },
  });
  const snapshot = (location: FixLocation = origin) =>
    hosted.feed(location).pipe(
      Stream.runHead,
      Effect.map(Option.getOrThrow),
      Effect.map((v) => v.results),
    );
  const file = (jobId: string) => path.join(worktree(jobId), "checkout.html");
  return { ...hosted, snapshot, access, received, worktree, fs, git, html, launched, finish, file };
});

it.effect("expires the handoff at ten minutes and creates no project work", () =>
  Effect.gen(function* () {
    const s = yield* setup;
    const ref = yield* s.action(request);
    yield* TestClock.adjust("10 minutes");
    yield* s.action({ action: "approve", ...ref }).pipe(Effect.flip);
    assert.strictEqual((yield* s.snapshot())[0]?.job.phase, "expired");
    assert.deepEqual(s.received, []);
    assert.isFalse(yield* s.fs.exists(s.worktree(ref.jobId)));
    const next = yield* s.action(request);
    assert.notEqual(next.jobId, ref.jobId);
    yield* s.action({ ...next, action: "decline" });
    assert.deepEqual(
      (yield* s.snapshot()).map(({ job }) => job.phase),
      ["expired"],
    );
  }).pipe(Effect.provide(checkoutLayer)),
);

it.effect.each(["worker", "lead", "provider", "browser"] as const)(
  "rejects changed %s access between review and approval",
  (scope) =>
    Effect.gen(function* () {
      const s = yield* setup;
      const ref = yield* s.action({
        ...request,
        worker: { id: "fd7ae2d3-aee8-4045-aca8-7fa5af41c3ac", revision: 1 },
      });
      s.access[scope] = false;
      yield* s.action({ ...ref, action: "approve" }).pipe(Effect.flip);
      if (scope === "worker") assert.deepEqual(yield* s.snapshot(), []);
      assert.deepEqual(s.received, []);
      assert.isFalse(yield* s.fs.exists(s.worktree(ref.jobId)));
    }).pipe(Effect.provide(checkoutLayer)),
);

it.effect(
  "refuses a branch swap even at the approved commit, and has no legacy-host fallback",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      const ref = yield* s.action(request);
      yield* s.git("switch", "-q", "-c", "unrelated");
      yield* s.action({ ...ref, action: "approve" }).pipe(Effect.flip);
      assert.isFalse(yield* s.fs.exists(s.worktree(ref.jobId)));
      assert.strictEqual(
        (yield* unavailableService.action(request).pipe(Effect.flip)).code,
        "unsupported",
      );
      assert.strictEqual(
        (yield* unavailableService.feed(origin).pipe(Stream.runHead, Effect.flip)).code,
        "unsupported",
      );
    }).pipe(Effect.provide(checkoutLayer)),
);

it.effect(
  "racing approvals start one worker, stop beats late completion and retry needs fresh authority",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      const forged = { ...request, approvedByDevice: "tablet" };
      const ref = yield* s.action(forged);
      const proposal = (yield* s.snapshot())[0]!.job;
      assert.strictEqual(proposal.phase, "proposed");
      assert.notProperty(proposal, "approvedByDevice");
      assert.strictEqual(proposal.createdAt, proposal.updatedAt);
      assert.isNull(proposal.threadId);
      assert.isNull(proposal.runId);
      assert.deepEqual(s.received, []);
      assert.isFalse(yield* s.fs.exists(s.worktree(ref.jobId)));
      const clients = ["mobile", "desktop"] as const;
      const claimed = yield* Effect.forEach(
        clients,
        (device) => s.action({ ...ref, action: "approve" }, device).pipe(Effect.result),
        { concurrency: 2 },
      );
      const winner = clients[claimed.findIndex((r) => r._tag === "Success")];
      assert.strictEqual(claimed.filter((r) => r._tag === "Success").length, 1);
      yield* Deferred.await(s.launched);
      const job = (yield* s.snapshot())[0]!.job;
      assert.strictEqual(job.phase, "checking");
      assert.strictEqual(job.approvedByDevice, winner);
      assert.strictEqual(job.createdAt, proposal.createdAt);
      assert.strictEqual(s.received.length, 1);
      assert.strictEqual(job.threadId, ref.jobId);
      yield* s.action({ action: "stop", jobId: job.jobId, revision: job.revision });
      yield* Deferred.succeed(s.finish, undefined);
      const retry = yield* s.action({ ...ref, action: "approve" }, "tablet").pipe(Effect.flip);
      assert.strictEqual(retry.code, "conflict");
      const [updated] = yield* s.snapshot();
      assert.strictEqual(updated?.job.phase, "stopped");
      assert.strictEqual(updated?.job.approvedByDevice, winner);
      assert.strictEqual(updated?.proof, null);
      assert.strictEqual(yield* s.fs.readFileString(s.file(ref.jobId)), s.html);
      const next = yield* s.action(request);
      assert.notEqual(next.jobId, ref.jobId);
      assert.isFalse(yield* s.fs.exists(s.worktree(next.jobId)));
      assert.strictEqual(s.received.length, 1);
    }).pipe(Effect.provide(checkoutLayer)),
);

it.effect.each(["stop", "decline"] as const)(
  "%s withdraws an approval still waiting for browser preflight",
  (action) =>
    Effect.gen(function* () {
      const s = yield* setup;
      const ref = yield* s.action(request);
      const checking = yield* Deferred.make<void>();
      const finish = yield* Deferred.make<void>();
      s.access.readiness = Deferred.succeed(checking, undefined).pipe(
        Effect.andThen(Deferred.await(finish)),
      );
      const approval = yield* s
        .action({ ...ref, action: "approve" }, "desktop")
        .pipe(Effect.result, Effect.forkChild);
      yield* Deferred.await(checking);
      yield* s.action({ ...ref, action }, "mobile");
      yield* Deferred.succeed(finish, undefined);
      const response = yield* Fiber.join(approval);
      assert.ok(response._tag === "Failure");
      assert.strictEqual(response.failure.code, "conflict");
      assert.isFalse(yield* s.fs.exists(s.worktree(ref.jobId)));
      assert.deepEqual(s.received, []);
      assert.deepEqual(yield* s.snapshot(), []);
    }).pipe(Effect.provide(checkoutLayer)),
);
it.effect("does not report a failed interrupt as stopped or let another attempt bypass it", () =>
  Effect.gen(function* () {
    const s = yield* setup;
    const ref = yield* s.action(request);
    yield* s.action({ ...ref, action: "approve" });
    yield* Deferred.await(s.launched);
    const job = (yield* s.snapshot())[0]!.job;
    s.access.stop = false;
    yield* s
      .action({ action: "stop", jobId: job.jobId, revision: job.revision })
      .pipe(Effect.result);
    const unconfirmed = (yield* s.snapshot())[0]!.job;
    assert.strictEqual(unconfirmed.phase, "stopping");
    assert.strictEqual(unconfirmed.reason, "interrupted");
    assert.strictEqual(unconfirmed.runId, job.runId);
    yield* s.action(request).pipe(Effect.flip);
    s.access.stop = true;
    yield* s.action({ action: "stop", jobId: job.jobId, revision: unconfirmed.revision });
    yield* Deferred.succeed(s.finish, undefined);
    assert.strictEqual((yield* s.snapshot())[0]?.job.phase, "stopped");
    assert.strictEqual(s.received.length, 1);
  }).pipe(Effect.provide(checkoutLayer)),
);

it.live("withdraws a passing result if a live preview loses its browser", () =>
  Effect.gen(function* () {
    const s = yield* setup;
    const ref = yield* s.action(request);
    yield* s.action({ ...ref, action: "approve" });
    yield* Deferred.await(s.launched);
    yield* Deferred.succeed(s.finish, undefined);
    const feed = yield* s.feed(origin).pipe(
      Stream.filter(({ results }) => results.some(({ job }) => !fixRunning(job.phase))),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
    );
    const { job } = feed.results[0]!;
    assert.strictEqual(job.phase, "verified");
    s.access.browser = false;
    yield* s
      .preview({
        jobId: job.jobId,
        revision: job.revision,
        afterId: job.afterId!,
        subtotalCents: 5000,
      })
      .pipe(Effect.flip);
    const [updated] = yield* s.snapshot();
    assert.strictEqual(updated?.job.phase, "unavailable");
    assert.isNull(updated?.proof);
    assert.isDefined(updated?.job.lastCheck?.revision);
    assert.isDefined(updated?.job.lastCheck?.finishedAt);
    yield* s.action({ ...ref, revision: job.revision, action: "keep" }).pipe(Effect.flip);
  }).pipe(Effect.provide(checkoutLayer)),
);

it.live("Stop leading keeps a confirmed user run but disabling the worker hides the result", () =>
  Effect.gen(function* () {
    const s = yield* setup;
    const ref = yield* s.action({
      ...request,
      worker: { id: "4c606c0f-9761-4471-aad9-9e59893b3b9d", revision: 1 },
    });
    yield* s.action({ ...ref, action: "approve" });
    yield* Deferred.await(s.launched);
    s.access.lead = false;
    yield* Deferred.succeed(s.finish, undefined);
    const [current] = yield* s.feed(origin).pipe(
      Stream.filter(({ results }) =>
        results.some(({ job }) =>
          ["verified", "stopped", "failed", "unavailable"].includes(job.phase),
        ),
      ),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
      Effect.map((r) => r.results),
    );
    assert.strictEqual(current?.job.phase, "verified");
    assert.strictEqual(current?.proof?.after.passed, 3);
    assert.strictEqual(
      yield* s.fs.readFileString(s.file(ref.jobId)),
      s.html.replace(original, corrected),
    );
    s.access.worker = false;
    assert.deepEqual(yield* s.snapshot(), []);
    yield* s
      .preview({
        jobId: ref.jobId,
        revision: current!.job.revision,
        afterId: current!.job.afterId!,
        subtotalCents: 5000,
      })
      .pipe(Effect.flip);
  }).pipe(Effect.provide(checkoutLayer)),
);

const home = { kind: "home", id: "4a64adbd-b4b7-4edc-86aa-62778e3c3c6e", revision: 1 } as const;
const directory: BotDirectory = {
  bots: [
    {
      id: home.id,
      revision: 1,
      name: "Loopy",
      avatar: "Sunny",
      enabled: true,
      homeThreadId: null,
      modelSelection: null,
      needsReview: false,
      toolCount: 0,
      pending: 0,
    },
  ],
  connectors: [],
};
const scopes = clientRpcRequiredScopes(WS_METHODS.privateFixFeed, {});
function directoryRow(s: Effect.Success<typeof setup>, sessionScopes = scopes, bots = directory) {
  return s
    .directory(Stream.succeed(bots).pipe(Stream.concat(Stream.never)), sessionScopes)
    .pipe(Stream.runHead, Effect.map(Option.getOrThrow));
}

it.effect(
  "restricts checkout hints to the current authorized Home and names no run before approval",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      const ref = yield* s.action({ ...request, origin: home });
      const status = yield* directoryRow(s);
      assert.deepEqual(status, {
        ...directory,
        bots: [
          {
            ...directory.bots[0]!,
            checkout: { status: "approval", updatedAt: DateTime.formatIso(yield* DateTime.now) },
          },
        ],
      });
      for (const missing of scopes) {
        assert.deepEqual(
          yield* directoryRow(
            s,
            scopes.filter((scope) => scope !== missing),
          ),
          directory,
        );
      }
      for (const patch of [
        { enabled: false },
        { revision: 2 },
        { id: "2c59d300-095b-4b34-b609-ca7e7b6dc2a1" },
      ]) {
        const other = { ...directory, bots: [{ ...directory.bots[0]!, ...patch }] };
        assert.deepEqual(yield* directoryRow(s, scopes, other), other);
      }
      yield* s.action({ ...ref, action: "decline" });
      assert.deepEqual(yield* directoryRow(s), directory);
    }).pipe(Effect.provide(checkoutLayer)),
);

it.live("stops for lost access inside an accepted edit and preserves the file", () =>
  Effect.gen(function* () {
    const s = yield* setup;
    const ref = yield* s.action(request);
    yield* s.action({ ...ref, action: "approve" });
    yield* Deferred.await(s.launched);
    yield* Deferred.succeed(s.finish, undefined);
    const settled = s.feed(origin).pipe(
      Stream.filter(({ results }) => results.some(({ job }) => !fixRunning(job.phase))),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
      Effect.map(({ results }) => results[0]!),
    );
    const { job } = yield* settled;
    assert.strictEqual(job.phase, "verified");
    yield* s.fs.writeFileString(s.file(job.jobId), s.html);
    s.access.loseAccessOnEdit = true;
    yield* s.action({ action: "repair", jobId: job.jobId, revision: job.revision }, "desktop");
    const stopped = yield* settled;
    assert.strictEqual(stopped.job.reason, "scope");
    assert.strictEqual(stopped.job.phase, "stopped");
    assert.isNull(stopped.proof);
    assert.strictEqual(yield* s.fs.readFileString(s.file(job.jobId)), s.html);
    assert.strictEqual(s.received.length, 1);
  }).pipe(Effect.provide(checkoutLayer)),
);

it.live("attributes a newly authorized edit to its own session, including unknown devices", () =>
  Effect.gen(function* () {
    const s = yield* setup;
    const ref = yield* s.action(request);
    yield* s.action({ ...ref, action: "approve" }, "tablet");
    yield* Deferred.await(s.launched);
    yield* Deferred.succeed(s.finish, undefined);
    for (const device of ["mobile", undefined] as const) {
      yield* s.feed(origin).pipe(
        Stream.filter(({ results }) => results.some(({ job }) => !fixRunning(job.phase))),
        Stream.runHead,
      );
      const { job } = (yield* s.snapshot())[0]!;
      yield* s.action({ action: "repair", jobId: job.jobId, revision: job.revision }, device);
      const [next] = yield* s.snapshot();
      assert.strictEqual(next?.job.approvedByDevice, device);
    }
  }).pipe(Effect.provide(checkoutLayer)),
);

it.live("only shows passing checks in the directory while the checkout still matches", () =>
  Effect.gen(function* () {
    const s = yield* setup;
    const worker = { id: "0b5078fa-b618-423d-aa13-8e9e1b3e98b0", revision: 1 };
    const ref = yield* s.action({ ...request, origin: home, worker });
    yield* s.action({ ...ref, action: "approve" }, "tablet");
    yield* Deferred.await(s.launched);
    assert.strictEqual((yield* s.snapshot(home))[0]?.job.approvedByDevice, "tablet");
    const run = { threadId: ref.jobId, runId: "run-" + ref.jobId };
    const working = (yield* directoryRow(s)).bots[0]?.checkout;
    assert.strictEqual(working?.status, "working");
    assert.deepEqual(working?.run, run, "The worker thread's row follows this exact run");
    assert.hasAllKeys(working, ["status", "updatedAt", "run"], "Evidence stays in the chats");
    assert.deepEqual(yield* directoryRow(s, scopes.slice(1)), directory);
    yield* Deferred.succeed(s.finish, undefined);
    yield* s.feed(home).pipe(
      Stream.filter(({ results }) => results.some(({ job }) => !fixRunning(job.phase))),
      Stream.runHead,
    );
    assert.deepEqual((yield* directoryRow(s)).bots[0]?.checkout?.status, { passed: 3 });
    assert.deepEqual(yield* s.kept(worker.id), [], "Verified is not kept");
    const { job } = (yield* s.snapshot(home))[0]!;
    yield* s.action({ action: "keep", jobId: ref.jobId, revision: job.revision });
    const [lesson] = yield* s.kept(worker.id);
    assert.deepInclude(lesson, {
      kind: "checkout",
      jobId: ref.jobId,
      projectId: request.projectId,
    });
    assert.deepEqual(yield* s.kept(home.id), [], "The worker learns, not the Home that asked");
    yield* s.fs.writeFileString(
      s.file(ref.jobId),
      s.html.replace(original, "subtotalCents >= 5100"),
    );
    assert.deepEqual(yield* s.kept(worker.id), []);
    const stale = (yield* directoryRow(s)).bots[0]?.checkout;
    assert.strictEqual(stale?.status, "stale");
    assert.deepEqual(stale?.run, run);
    assert.notProperty((yield* s.snapshot(home))[0]!.job, "approvedByDevice");
    s.access.worker = false;
    assert.deepEqual(yield* s.snapshot(home), []);
    assert.deepEqual(yield* directoryRow(s), directory);
  }).pipe(Effect.provide(checkoutLayer)),
);

it.effect(
  "updates a single bot subscription when a proposal arrives and expires with no chat open",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      const inbox = yield* Queue.unbounded<BotDirectory>();
      yield* s.directory(Stream.succeed(directory).pipe(Stream.concat(Stream.never)), scopes).pipe(
        Stream.runForEach((item) => Queue.offer(inbox, item)),
        Effect.forkScoped,
      );
      assert.deepEqual(yield* Queue.take(inbox), directory);
      yield* s.action({ ...request, origin: home });
      assert.strictEqual((yield* Queue.take(inbox)).bots[0]?.checkout?.status, "approval");
      yield* TestClock.adjust("10 minutes");
      assert.strictEqual((yield* Queue.take(inbox)).bots[0]?.checkout?.status, "expired");
      assert.deepEqual(s.received, []);
    }).pipe(Effect.provide(checkoutLayer)),
);
