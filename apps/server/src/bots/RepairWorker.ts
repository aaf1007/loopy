import {
  BotError,
  CommandId,
  MessageId,
  type ProjectRepair,
  repairRunActive,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { GitWorkflowService } from "../git/GitWorkflowService.ts";
import { OrchestratorV2 } from "../orchestration-v2/Orchestrator.ts";
import { ProjectionStoreThreadNotFoundError } from "../orchestration-v2/ProjectionStore.ts";
import { ThreadLaunchService } from "../orchestration-v2/ThreadLaunchService.ts";
import { hash } from "./checkout/Checkout.ts";
import { makeRepository } from "./checkout/CheckoutWorkspace.ts";
import { denied } from "./checkout/FixAuthority.ts";

const unavailable = () =>
  new BotError({ code: "offline", message: "Open the project thread to check the worker." });
const messageId = (job: ProjectRepair) => MessageId.make("repair-" + job.id);
const branch = (job: ProjectRepair) => "loopy/fix-" + job.id.slice(0, 12);
const missingThread = Schema.is(ProjectionStoreThreadNotFoundError);

export const make = Effect.gen(function* () {
  const git = yield* GitWorkflowService;
  const launch = yield* ThreadLaunchService;
  const engine = yield* OrchestratorV2;
  const { locate } = yield* makeRepository();

  // Bind an already-prepared checkout. Ordinary new-thread preparation can choose a fallback base, name a branch using a different model and run setup scripts.
  const prepare = Effect.fn("RepairWorker.prepare")(function* (job: ProjectRepair) {
    const { worktree } = yield* git.createWorktree(
      { cwd: job.workspaceRoot, refName: job.baseSha, newRefName: branch(job), path: null },
      { submodules: "none" },
    );
    return worktree.path;
  }, Effect.mapError(unavailable));
  const start = Effect.fn("RepairWorker.start")(function* (
    job: ProjectRepair,
    validate: Effect.Effect<void, BotError>,
  ) {
    const { threadId, worktreePath, worker } = job;
    if (!threadId || !worktreePath) return yield* denied();
    const checkout = yield* locate(job.workspaceRoot, { ...job, worktreePath, jobId: job.id }).pipe(
      Effect.mapError(denied),
    );
    if (hash(checkout.root) !== job.identity || checkout.baseSha !== job.baseSha)
      return yield* denied();
    yield* validate;
    const { projection } = yield* launch
      .launch({
        commandId: CommandId.make("repair-" + job.id),
        threadId,
        projectId: job.projectId,
        title: job.task.slice(0, 80).trim(),
        titleRenamed: true,
        modelSelection: job.modelSelection,
        runtimeMode: "approval-required",
        interactionMode: "default",
        workspaceStrategy: { type: "existing_worktree", worktreePath, branch: branch(job) },
        ...(worker
          ? {
              bot: { id: worker.id, home: false, connectorAccess: "none" },
              expectedBotRevision: worker.revision,
            }
          : {}),
        initialMessage: {
          messageId: messageId(job),
          text: job.task,
          attachments: job.screenshot ? [job.screenshot] : [],
        },
        createdBy: "user",
        creationSource: "web",
      })
      .pipe(Effect.mapError(unavailable));
    const run = projection.runs.find(
      (r) => r.threadId === threadId && r.userMessageId === messageId(job),
    );
    if (!run) return yield* unavailable();
    return run.id;
  });
  const current = Effect.fn("RepairWorker.current")(function* (job: ProjectRepair) {
    if (!job.threadId) return yield* denied();
    const records = yield* engine
      .getThreadRecords(job.threadId, ["runs", "turnItems"], {
        ...(job.runId ? { runIds: [job.runId], turnItemRunId: job.runId } : {}),
        turnItemStatuses: ["waiting"],
      })
      .pipe(
        Effect.timeout("5 seconds"),
        Effect.catchTags({
          OrchestratorProjectionError: (error) =>
            missingThread(error.cause) && error.cause.threadId === job.threadId
              ? Effect.succeed(null)
              : Effect.fail(error),
        }),
      );
    if (records && records.thread.id !== job.threadId) return yield* denied();
    const run = records?.runs.find((r) => r.userMessageId === messageId(job));
    // A missing projection can rule out a launch, but can never retire a known run.
    if (!records || !run) {
      if (job.phase === "starting" && !job.runId) return null;
      return yield* unavailable();
    }
    const { thread, turnItems } = records;
    if (run.threadId !== job.threadId || (job.runId && run.id !== job.runId))
      return yield* denied();
    const restricted = Boolean(
      thread.projectId !== job.projectId ||
      thread.archivedAt ||
      thread.deletedAt ||
      thread.worktreePath !== job.worktreePath ||
      (thread.bot?.id ?? null) !== (job.worker?.id ?? null),
    );
    const waiting =
      repairRunActive(run.status) &&
      turnItems.some(
        (item) =>
          item.runId === run.id &&
          (item.type === "approval_request" || item.type === "user_input_request"),
      );
    return { id: run.id, status: waiting ? ("waiting" as const) : run.status, restricted };
  }, Effect.mapError(unavailable));
  const stop = Effect.fn("RepairWorker.stop")(function* (job: ProjectRepair) {
    if (!job.threadId || !job.runId) return yield* denied();
    const run = yield* current(job);
    if (!run) return yield* unavailable();
    if (!repairRunActive(run.status)) return;
    yield* engine.dispatch({
      type: "run.interrupt",
      commandId: CommandId.make("repair-stop-" + run.id),
      threadId: job.threadId,
      runId: run.id,
    });
  }, Effect.mapError(unavailable));
  const changes = (jobs: readonly ProjectRepair[]) =>
    engine.streamDomainEvents.pipe(
      Stream.filter((e) => {
        if (e.type === "thread.unarchived") return jobs.some((job) => job.threadId === e.threadId);
        if (e.type === "run.updated") return jobs.some((job) => job.runId === e.payload.id);
        if (e.type !== "turn-item.updated") return false;
        const item = e.payload;
        return (
          (item.type === "approval_request" || item.type === "user_input_request") &&
          jobs.some((job) => job.runId && job.runId === item.runId)
        );
      }),
      Stream.map(() => undefined),
      Stream.mapError(unavailable),
    );
  return { prepare, start, current, stop, changes };
});
