import { assert, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { GitWorkflowService } from "../git/GitWorkflowService.ts";
import { OrchestratorV2 } from "../orchestration-v2/Orchestrator.ts";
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
      assert.deepEqual(input?.bot, { id: job.worker.id, home: false });
      assert.strictEqual(input?.expectedBotRevision, 2);
      assert.strictEqual(input?.initialMessage?.text, job.task);
      assert.strictEqual(input?.initialMessage?.senderThreadId, undefined);
    }).pipe(Effect.provide(checkoutLayer)),
);
