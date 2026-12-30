import {
  BotError,
  CommandId,
  MessageId,
  ThreadId,
  type FixJob,
  type RunId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Option from "effect/Option";
import * as ThreadLaunch from "../../orchestration-v2/ThreadLaunchService.ts";
import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import { replay } from "./FixAuthority.ts";

const interrupted = () =>
  new BotError({ code: "offline", message: "The checkout worker did not finish." });

export const make = Effect.gen(function* () {
  const launch = yield* ThreadLaunch.ThreadLaunchService;
  const engine = yield* Orchestrator.OrchestratorV2;
  const openReview = Effect.fn("FixWorker.openReview")(function* ({
    jobId,
    projectId,
    worktreePath,
  }: Pick<FixJob, "jobId" | "projectId" | "worktreePath">) {
    const threadId = ThreadId.make(jobId);
    // A review destination only. Even an empty launch message would start a provider turn.
    yield* engine.dispatch({
      type: "thread.create",
      commandId: CommandId.make("checkout-review-" + jobId),
      threadId,
      projectId,
      worktreePath,
      branch: "loopy/checkout-" + jobId,
      title: "Guest checkout",
      titleRenamed: true,
      modelSelection: { instanceId: replay, model: "checkout" },
      runtimeMode: "approval-required",
      interactionMode: "default",
      createdBy: "user",
      creationSource: "web",
    });
    return threadId;
  }, Effect.mapError(interrupted));
  const start = Effect.fn("FixWorker.start")(function* (job: FixJob) {
    const messageId = MessageId.make("checkout-" + job.jobId);
    const { threadId, projection } = yield* launch.launch({
      commandId: CommandId.make("checkout-" + job.jobId),
      threadId: ThreadId.make(job.jobId),
      projectId: job.projectId,
      title: job.access === "repair" ? "Fix guest checkout" : "Review guest checkout",
      titleRenamed: true,
      modelSelection: { instanceId: replay, model: "checkout" },
      runtimeMode: "approval-required",
      interactionMode: "default",
      workspaceStrategy: { type: "existing_worktree", worktreePath: job.worktreePath },
      ...(job.worker
        ? {
            bot: { id: job.worker.id, home: false, connectorAccess: "none" },
            expectedBotRevision: job.worker.revision,
          }
        : {}),
      initialMessage: {
        messageId,
        attachments: [],
        text:
          job.access === "repair"
            ? "Reproduce the $55 total on a $50 guest order in checkout.html. Correct free shipping at $50 and test $49.99, $50 and $50.01 locally."
            : "Check shipping in checkout.html for guest orders of $49.99, $50 and $50.01. Report the totals. Leave the files untouched.",
      },
      createdBy: "user",
      creationSource: "web",
    });
    const run = projection.runs.find((row) => row.userMessageId === messageId);
    if (
      !run ||
      threadId !== job.jobId ||
      projection.thread.worktreePath !== job.worktreePath ||
      (projection.thread.bot?.id ?? null) !== (job.worker?.id ?? null) ||
      (job.worker && projection.thread.bot?.connectorAccess !== "none")
    ) {
      if (run && threadId === job.jobId)
        yield* stop({ threadId, runId: run.id, revision: job.revision });
      return yield* interrupted();
    }
    return { threadId, runId: run.id };
  }, Effect.mapError(interrupted));
  const completed = Effect.fn("FixWorker.completed")(function* (threadId: ThreadId, runId: RunId) {
    const done = yield* engine.streamStoredEventsFrom({ threadId, eventType: "run.updated" }).pipe(
      Stream.filter(
        (row) =>
          row.event.type === "run.updated" &&
          row.event.payload.id === runId &&
          ["completed", "failed", "cancelled", "interrupted", "waiting"].includes(
            row.event.payload.status,
          ),
      ),
      Stream.runHead,
    );
    if (
      Option.isNone(done) ||
      done.value.event.type !== "run.updated" ||
      done.value.event.payload.status !== "completed"
    )
      return yield* interrupted();
  }, Effect.mapError(interrupted));
  const stop = Effect.fn("FixWorker.stop")(function* (
    job: Pick<FixJob, "threadId" | "runId" | "revision">,
  ) {
    if (!job.threadId || !job.runId) return;
    const { runs } = yield* engine.getThreadRecords(job.threadId, ["runs"], {
      runIds: [job.runId],
    });
    const run = runs.find((item) => item.id === job.runId);
    if (!run) return yield* interrupted();
    if (["completed", "failed", "interrupted", "cancelled"].includes(run.status)) return;
    yield* engine.dispatch({
      type: "run.interrupt",
      commandId: CommandId.make(`checkout-stop-${job.runId}-${job.revision}`),
      threadId: job.threadId,
      runId: job.runId,
    });
  }, Effect.mapError(interrupted));
  return { start, completed, stop, openReview };
});
