import { assert, it } from "@effect/vitest";
import { MessageId, RunId, ThreadId, type OrchestrationV2Run } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { GitWorkflowService } from "../git/GitWorkflowService.ts";
import { idleThreadProjection, liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import { OrchestratorProjectionError, OrchestratorV2 } from "../orchestration-v2/Orchestrator.ts";
import {
  ProjectionStoreReadError,
  ProjectionStoreThreadNotFoundError,
} from "../orchestration-v2/ProjectionStore.ts";
import {
  ThreadLaunchError,
  ThreadLaunchService,
  type ThreadLaunchInput,
} from "../orchestration-v2/ThreadLaunchService.ts";
import { checkoutFixture, checkoutLayer } from "./checkout/CheckoutFixture.testkit.ts";
import { denied } from "./checkout/FixAuthority.ts";
import { proposal } from "./repair.testkit.ts";
import * as Checks from "./ProjectChecks.ts";
import * as Worker from "./RepairWorker.ts";

it.effect("only a confirmed missing launch is absent, and a lost worker cannot confirm Stop", () =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("repair-" + proposal.id);
    const starting = { ...proposal, threadId, phase: "starting" as const };
    const launched = { ...starting, phase: "launched" as const, runId: RunId.make("original") };
    let missing = false;
    const worker = yield* Worker.make.pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.mock(GitWorkflowService)({}),
          Layer.mock(ThreadLaunchService)({}),
          Layer.mock(OrchestratorV2)({
            getThreadRecords: () =>
              Effect.fail(
                new OrchestratorProjectionError({
                  threadId,
                  cause: missing
                    ? new ProjectionStoreThreadNotFoundError({ threadId })
                    : new ProjectionStoreReadError({ threadId }),
                }),
              ),
          }),
        ),
      ),
    );
    assert.strictEqual((yield* worker.current(starting).pipe(Effect.flip)).code, "offline");
    assert.strictEqual((yield* worker.stop(launched).pipe(Effect.flip)).code, "offline");
    missing = true;
    assert.isNull(yield* worker.current(starting));
    assert.strictEqual((yield* worker.stop(launched).pipe(Effect.flip)).code, "offline");
  }).pipe(Effect.provide(checkoutLayer)),
);

it.effect(
  "recovers and stops only the reviewed message on an archived worker with a follow-up",
  () =>
    Effect.gen(function* () {
      const threadId = ThreadId.make("repair-" + proposal.id);
      const job = { ...proposal, threadId, phase: "starting" as const };
      const shell = liveThreadShell(threadId);
      const original: OrchestrationV2Run = {
        threadId,
        id: RunId.make("original"),
        ordinal: 1,
        providerInstanceId: shell.providerInstanceId,
        modelSelection: job.modelSelection,
        providerThreadId: null,
        userMessageId: MessageId.make("repair-" + job.id),
        rootNodeId: null,
        activeAttemptId: null,
        status: "running",
        requestedAt: shell.createdAt,
        startedAt: null,
        completedAt: null,
        checkpointId: null,
        contextHandoffId: null,
      };
      const followUp = {
        ...original,
        id: RunId.make("next"),
        ordinal: 2,
        userMessageId: MessageId.make("next"),
      };
      const projection = idleThreadProjection({
        ...shell,
        projectId: job.projectId,
        archivedAt: shell.createdAt,
      });
      const stopped: RunId[] = [];
      const worker = yield* Worker.make.pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.mock(GitWorkflowService)({}),
            Layer.mock(ThreadLaunchService)({}),
            Layer.mock(OrchestratorV2)({
              getThreadRecords: () => Effect.succeed({ ...projection, runs: [original, followUp] }),
              dispatch: (command) => {
                assert.ok(command.type === "run.interrupt");
                assert.strictEqual(command.threadId, threadId);
                stopped.push(command.runId);
                return Effect.succeed({ sequence: 1, storedEvents: [] });
              },
            }),
          ),
        ),
      );
      assert.deepEqual(yield* worker.current(job), {
        id: original.id,
        restricted: true,
        status: "running",
      });
      const launched = { ...job, phase: "launched" as const, runId: original.id };
      yield* worker.stop(launched);
      assert.isTrue(yield* Effect.isFailure(worker.stop({ ...launched, runId: followUp.id })));
      assert.deepEqual(stopped, [original.id]);
    }).pipe(Effect.provide(checkoutLayer)),
);

it.live(
  "verifies the separate checkout and permissions again before dispatching only the reviewed brief",
  () =>
    Effect.gen(function* () {
      const { target } = yield* checkoutFixture();
      const checks = yield* Checks.make;
      const base = yield* checks.baseline(target.workspaceRoot, null);
      const job = {
        ...proposal,
        ...target,
        ...base,
        phase: "starting" as const,
        threadId: ThreadId.make("worker"),
        worker: { id: "e1530873-9326-4bbc-8e73-d83991796c80", revision: 2 },
      };
      const launches: ThreadLaunchInput[] = [];
      const worker = yield* Worker.make.pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.mock(GitWorkflowService)({}),
            Layer.mock(OrchestratorV2)({}),
            Layer.mock(ThreadLaunchService)({
              launch: (input) => {
                launches.push(input);
                return Effect.fail(
                  new ThreadLaunchError({
                    operation: "create-thread",
                    commandId: input.commandId,
                    projectId: job.projectId,
                    cause: "test",
                  }),
                );
              },
            }),
          ),
        ),
      );
      for (const change of [{ worktreePath: target.workspaceRoot }, { baseSha: "0".repeat(40) }]) {
        yield* worker.start({ ...job, ...change }, Effect.void).pipe(Effect.flip);
      }
      yield* worker.start(job, Effect.fail(denied())).pipe(Effect.flip);
      assert.deepEqual(launches, []);
      yield* worker.start(job, Effect.void).pipe(Effect.flip);
      assert.lengthOf(launches, 1);
      const [input] = launches;
      assert.strictEqual(input?.runtimeMode, "approval-required");
      assert.strictEqual(input?.workspaceStrategy.type, "existing_worktree");
      assert.deepEqual(input?.bot, {
        id: job.worker.id,
        home: false,
        connectorAccess: "none",
      });
      assert.strictEqual(input?.expectedBotRevision, 2);
      assert.strictEqual(input?.initialMessage?.text, job.task);
      assert.strictEqual(input?.initialMessage?.senderThreadId, undefined);
    }).pipe(Effect.provide(checkoutLayer)),
);
