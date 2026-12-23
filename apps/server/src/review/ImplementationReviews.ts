import {
  CommandId,
  IMPLEMENTATION_REVIEW_MAX_FINDINGS,
  type ImplementationReview,
  type ImplementationReviewBlocker,
  type ImplementationReviewer,
  ImplementationReviewError,
  type ImplementationReviewPreview,
  type ImplementationReviewReason,
  type ImplementationReviewStartInput,
  type ImplementationReviewTaskInput,
  isImplementationReviewOpen,
  isImplementationReviewResult,
  type NodeId,
  type OrchestrationV2AppThread,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Subagent,
  type ThreadId,
} from "@t3tools/contracts";
import {
  implementationReviewerBlocker,
  isImplementationReviewerCurrent,
  resolveImplementationReviewer,
} from "@t3tools/shared/implementationReview";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import { truncate } from "@t3tools/shared/String";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import type * as Scope from "effect/Scope";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import { checkpointRefForScopeOrdinal } from "../orchestration-v2/CheckpointService.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { makeCapture, ReviewBlocked, type ReviewChange } from "./ImplementationReviewChange.ts";
import { readFindings } from "./implementationReviewFindings.ts";

const MAX_CONCURRENT_REVIEWS = 2;
const MAX_DETAIL_LENGTH = 500;

const isReviewError = Schema.is(ImplementationReviewError);

const TERMINAL_TASK_STATUSES: ReadonlySet<string> = new Set([
  "completed",
  "failed",
  "cancelled",
  "interrupted",
]);
const ACTIVE_RUN_STATUSES: ReadonlySet<string> = new Set([
  "preparing",
  "starting",
  "running",
  "waiting",
]);
/** These say nothing about whether the reviewed change is still there. */
const UNREADABLE: ReadonlySet<ImplementationReviewBlocker> = new Set([
  "task_active",
  "checkout_missing",
  "baseline_missing",
  "snapshot_failed",
]);

/**
 * Sends one finished task's change to a provider the user approved, and records what came back.
 * The reviewer gets text and returns text: it has no tools, no checkout, and nothing it says is
 * acted on. The server owns every step, so clients only ask and read.
 */
export class ImplementationReviews extends Context.Service<
  ImplementationReviews,
  {
    /** What a review would share now. Also rechecks whether the last result is stale. */
    readonly preview: (
      input: ImplementationReviewTaskInput,
    ) => Effect.Effect<ImplementationReviewPreview, ImplementationReviewError>;
    readonly start: (
      input: ImplementationReviewStartInput,
    ) => Effect.Effect<void, ImplementationReviewError>;
    /** Skips a review that waits for its task, or cancels one that runs. */
    readonly stop: (
      input: ImplementationReviewTaskInput,
    ) => Effect.Effect<void, ImplementationReviewError>;
    readonly handle: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
    readonly run: () => Effect.Effect<void, never, Scope.Scope>;
  }
>()("t3/review/ImplementationReviews") {}

interface Target {
  readonly parent: OrchestrationV2AppThread;
  readonly task: OrchestrationV2Subagent;
}

const makeLocate =
  (projections: ProjectionStore.ProjectionStoreV2["Service"]) =>
  (input: ImplementationReviewTaskInput) =>
    Effect.gen(function* () {
      const { thread, subagents } = yield* projections.getThreadRecords(
        input.threadId,
        ["subagents"],
        { subagentIds: [input.taskId] },
      );
      const task = subagents.find(
        (candidate) => candidate.id === input.taskId && candidate.origin === "app_owned",
      );
      return task === undefined ? undefined : { parent: thread, task };
    });

const outcomeOf = (reason: ImplementationReviewReason) => ({
  status:
    reason === "reviewer_unsupported"
      ? ("unsupported" as const)
      : reason === "setting_changed" || reason === "reviewer_changed"
        ? ("skipped" as const)
        : ("unavailable" as const),
  reason,
});

const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const random = yield* SecureRandom.SecureRandom;
  const digest = yield* Digest.Digest;
  const captureChange = yield* makeCapture;
  const locate = makeLocate(projections);
  const running = yield* FiberMap.make<NodeId>();
  const slots = yield* Semaphore.make(MAX_CONCURRENT_REVIEWS);

  /** False when the review moved on meanwhile, such as by a stop or a rerun. */
  const record = Effect.fn("ImplementationReviews.record")(function* (
    task: Pick<OrchestrationV2Subagent, "id" | "threadId">,
    expected: ImplementationReview | undefined,
    review: ImplementationReview,
  ) {
    return yield* engine
      .dispatch({
        type: "delegated_task.review.record",
        commandId: CommandId.make(`server:implementation-review:${yield* random.uuidV4()}`),
        parentThreadId: task.threadId,
        taskId: task.id,
        expected:
          expected === undefined
            ? null
            : { attemptId: expected.attemptId, status: expected.status },
        review,
      })
      .pipe(
        Effect.as(true),
        Effect.catchTags({ OrchestratorDispatchError: () => Effect.succeed(false) }),
      );
  });

  const finish = Effect.fnUntraced(function* (
    task: OrchestrationV2Subagent,
    current: ImplementationReview,
    outcome: Pick<ImplementationReview, "status"> & Partial<ImplementationReview>,
  ) {
    return yield* record(task, current, {
      ...current,
      ...outcome,
      completedAt: DateTime.formatIso(yield* DateTime.now),
    });
  });

  /** The task's whole change so far, or why it cannot be read whole. */
  const readChange = Effect.fn("ImplementationReviews.readChange")(function* (
    task: OrchestrationV2Subagent,
  ) {
    const block = (blocker: ImplementationReviewBlocker) => new ReviewBlocked({ blocker });
    if (task.childThreadId === null) return yield* block("remote_task");
    const child = yield* projections.getThreadRecords(task.childThreadId, [
      "runs",
      "checkpointScopes",
    ]);
    if (child.runs.some((run) => ACTIVE_RUN_STATUSES.has(run.status))) {
      return yield* block("task_active");
    }
    // Repositories inside the folder have their own snapshots, so this one would leave them out.
    if (child.checkpointScopes.some((scope) => typeof scope.repositoryPath === "string")) {
      return yield* block("multiple_repositories");
    }
    const scope = child.checkpointScopes.find((candidate) => candidate.kind === "root_run");
    const first = child.runs
      .filter(
        (run) =>
          run.delegatedTaskId === task.id ||
          (run.delegatedTaskId === undefined &&
            child.thread.forkedFrom?.type === "node" &&
            child.thread.forkedFrom.nodeId === task.id),
      )
      .toSorted((left, right) => left.ordinal - right.ordinal)[0];
    if (scope === undefined || first === undefined) return yield* block("baseline_missing");
    return yield* captureChange({
      cwd: scope.cwd,
      baselineRef: yield* checkpointRefForScopeOrdinal({
        scopeId: scope.id,
        ordinalWithinScope: Math.max(0, first.ordinal - 1),
      }).pipe(Effect.provideService(Digest.Digest, digest)),
      otherBytes: new TextEncoder().encode(task.prompt).byteLength,
    });
  });

  const sharesCheckout = Effect.fnUntraced(function* (target: Target) {
    if (target.task.childThreadId === null) return false;
    const child = yield* projections.getThread(target.task.childThreadId);
    return child.worktreePath === null || child.worktreePath === target.parent.worktreePath;
  });

  /** Why this reviewer may not receive the task's change now, or null when it may. */
  const blockerOf = Effect.fnUntraced(function* (
    { parent, task }: Target,
    reviewer: ImplementationReviewer,
  ) {
    const settings = yield* serverSettings.getSettings;
    return (
      implementationReviewerBlocker({
        settings,
        projectId: parent.projectId,
        reviewer,
        implementer: {
          driver: task.driver,
          instanceId: task.providerInstanceId,
          model: task.executedModel ?? task.model,
        },
      }) ?? (isImplementationReviewerCurrent(settings, reviewer) ? null : "reviewer_changed")
    );
  });

  /** The same, for a recorded review: an automatic one also needs the project's approval to stand. */
  const refusalOf = Effect.fnUntraced(function* (target: Target, review: ImplementationReview) {
    if (review.trigger === "automatic") {
      const approved = resolveImplementationReviewer(
        yield* serverSettings.getSettings,
        target.parent.projectId,
      );
      if (!Equal.equals(approved, review.reviewer)) return "setting_changed";
    }
    return yield* blockerOf(target, review.reviewer);
  });

  const inspect = (task: OrchestrationV2Subagent) =>
    readChange(task).pipe(
      Effect.map(({ snapshot, files }) => ({ blocker: null, snapshot, files })),
      Effect.catchTags({
        ReviewBlocked: ({ blocker }) => Effect.succeed({ blocker, snapshot: null, files: [] }),
      }),
    );

  /** Whether the change is no longer the one reviewed, or undefined when that cannot be told. */
  const isStale = (
    reviewed: string,
    now: Effect.Success<ReturnType<typeof inspect>>,
  ): boolean | undefined => {
    if (now.blocker === null) return now.snapshot.id !== reviewed;
    return UNREADABLE.has(now.blocker) ? undefined : true;
  };

  const recordStale = Effect.fnUntraced(function* (
    task: OrchestrationV2Subagent,
    now: Effect.Success<ReturnType<typeof inspect>>,
  ) {
    const { review } = task;
    if (review?.snapshot === undefined || !isImplementationReviewResult(review)) return;
    const stale = isStale(review.snapshot.id, now);
    if (stale === undefined || stale === (review.stale ?? false)) return;
    yield* record(task, review, { ...review, stale });
  });

  /** Settles `current` as failed when `work` ends without settling it. */
  const settling = <A, E, R>(
    task: OrchestrationV2Subagent,
    current: ImplementationReview,
    work: Effect.Effect<A, E, R>,
  ) =>
    work.pipe(
      Effect.catchCause((cause) => {
        if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt;
        const failure = Cause.squash(cause);
        const detail = Predicate.hasProperty(failure, "detail") ? String(failure.detail) : "";
        return Effect.logWarning("Implementation review failed", { taskId: task.id, cause }).pipe(
          Effect.andThen(
            finish(task, current, {
              status: "failed",
              reason: "reviewer_failed",
              ...(detail === "" ? {} : { detail: truncate(detail, MAX_DETAIL_LENGTH) }),
            }),
          ),
        );
      }),
    );

  /** Sends the change once and records the answer. `current` is this attempt's running record. */
  const send = Effect.fn("ImplementationReviews.send")(function* (
    target: Target,
    current: ImplementationReview,
    change: ReviewChange,
  ) {
    const { parent, task } = target;
    const { destination } = current.reviewer;
    const generate = textGeneration.generateImplementationReview;
    // Settings may have changed while this waited for a slot and read the change.
    const refusal =
      generate === undefined ? "reviewer_unsupported" : yield* refusalOf(target, current);
    if (generate === undefined || destination === undefined || refusal !== null) {
      const { snapshot: _unsent, ...unsent } = current;
      return yield* finish(task, unsent, outcomeOf(refusal ?? "reviewer_changed"));
    }
    const reply = yield* generate({
      task: task.prompt,
      patch: change.patch,
      maxFindings: IMPLEMENTATION_REVIEW_MAX_FINDINGS,
      modelSelection: current.reviewer,
      destination,
      projectId: parent.projectId,
    });
    const result = readFindings(reply, change.lines);
    if (result === null) {
      return yield* finish(task, current, { status: "failed", reason: "invalid_reply" });
    }
    const stale = isStale(change.snapshot.id, yield* inspect(task)) === true;
    return yield* finish(task, current, { ...result, ...(stale ? { stale } : {}) });
  });

  /** Runs on its own, so its caller never waits for a provider and a stop can interrupt it. */
  const fork = <E>(
    taskId: NodeId,
    work: Effect.Effect<unknown, E>,
    options?: { readonly onlyIfMissing?: boolean },
  ) =>
    FiberMap.run(
      running,
      taskId,
      slots
        .withPermit(work)
        .pipe(
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.interrupt
              : Effect.logWarning("Could not record an implementation review", { taskId, cause }),
          ),
        ),
      options,
    ).pipe(Effect.asVoid);

  // The process that owned these is gone. What it sent is unknown, so nothing is sent again.
  const settleInterrupted = yield* projections.getOpenImplementationReviews.pipe(
    Effect.flatMap(
      Effect.forEach(
        ({ parentThreadId, taskId }) =>
          locate({ threadId: parentThreadId, taskId }).pipe(
            Effect.flatMap((target) => {
              const review = target?.task.review;
              return target === undefined ||
                review === undefined ||
                (review.status === "waiting" && !TERMINAL_TASK_STATUSES.has(target.task.status))
                ? Effect.void
                : finish(target.task, review, { status: "failed", reason: "server_restarted" });
            }),
          ),
        { discard: true },
      ),
    ),
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not settle interrupted implementation reviews", { cause }),
    ),
    Effect.cached,
  );

  /** The automatic review of a task that just ended, if one was approved when it was requested. */
  const reviewFinished = Effect.fn("ImplementationReviews.reviewFinished")(function* (
    input: ImplementationReviewTaskInput,
  ) {
    const target = yield* locate(input);
    const waiting = target?.task.review;
    if (
      target === undefined ||
      waiting?.status !== "waiting" ||
      !TERMINAL_TASK_STATUSES.has(target.task.status)
    ) {
      return;
    }
    const { parent, task } = target;
    if (task.status !== "completed") {
      return yield* finish(task, waiting, { status: "skipped", reason: "task_not_completed" });
    }
    if (parent.archivedAt !== null || parent.deletedAt !== null) {
      return yield* finish(task, waiting, { status: "skipped", reason: "thread_closed" });
    }
    const refusal =
      (yield* refusalOf(target, waiting)) ??
      ((yield* sharesCheckout(target)) ? "shared_checkout" : null);
    if (refusal !== null) return yield* finish(task, waiting, outcomeOf(refusal));

    yield* settling(
      task,
      waiting,
      readChange(task).pipe(
        Effect.flatMap((change) => {
          const current: ImplementationReview = {
            ...waiting,
            status: "running",
            snapshot: change.snapshot,
          };
          return record(task, waiting, current).pipe(
            Effect.flatMap((mine) =>
              mine ? settling(task, current, send(target, current, change)) : Effect.void,
            ),
          );
        }),
        Effect.catchTags({
          ReviewBlocked: ({ blocker: reason }) => finish(task, waiting, outcomeOf(reason)),
        }),
      ),
    );
  });

  const refuse = (reason: ImplementationReviewError["reason"]) =>
    new ImplementationReviewError({ reason });
  const toReviewError = (cause: unknown) =>
    isReviewError(cause) ? cause : new ImplementationReviewError({ reason: "internal", cause });

  const requireTarget = (input: ImplementationReviewTaskInput) =>
    settleInterrupted.pipe(
      Effect.andThen(locate(input)),
      Effect.filterOrFail(
        (target) => target !== undefined,
        () => refuse("task_not_found"),
      ),
    );

  const preview: ImplementationReviews["Service"]["preview"] = Effect.fn(
    "ImplementationReviews.preview",
  )(function* (input) {
    const target = yield* requireTarget(input);
    const now = yield* inspect(target.task);
    yield* recordStale(target.task, now);
    return {
      ...now,
      sharedCheckout: yield* sharesCheckout(target),
      taskBytes: new TextEncoder().encode(target.task.prompt).byteLength,
    };
  }, Effect.mapError(toReviewError));

  const start: ImplementationReviews["Service"]["start"] = Effect.fn("ImplementationReviews.start")(
    function* (input) {
      const target = yield* requireTarget(input);
      const { task } = target;
      if (!TERMINAL_TASK_STATUSES.has(task.status)) return yield* refuse("task_active");
      if (task.review?.status === "running") return yield* refuse("already_running");
      const { reviewer } = input;
      const blocker = yield* blockerOf(target, reviewer);
      if (blocker !== null) return yield* refuse(blocker);
      const change = yield* readChange(task).pipe(
        Effect.catchTags({ ReviewBlocked: (error) => refuse(error.blocker) }),
      );
      if (change.snapshot.id !== input.snapshotId) return yield* refuse("snapshot_changed");
      const current: ImplementationReview = {
        attemptId: yield* random.uuidV4(),
        trigger: "manual",
        reviewer,
        status: "running",
        snapshot: change.snapshot,
        requestedAt: DateTime.formatIso(yield* DateTime.now),
        completedAt: null,
      };
      if (!(yield* record(task, task.review, current))) return yield* refuse("already_running");
      yield* fork(
        task.id,
        // A stop can land before this fiber exists, so the record decides whether to send.
        locate(input).pipe(
          Effect.flatMap((latest) =>
            latest?.task.review?.attemptId === current.attemptId &&
            latest.task.review.status === "running"
              ? settling(task, current, send(target, current, change))
              : Effect.void,
          ),
        ),
      );
    },
    Effect.mapError(toReviewError),
  );

  const stop: ImplementationReviews["Service"]["stop"] = Effect.fn("ImplementationReviews.stop")(
    function* (input) {
      const { task } = yield* requireTarget(input);
      const { review } = task;
      if (review === undefined || !isImplementationReviewOpen(review)) return;
      const stopped = yield* finish(
        task,
        review,
        review.status === "waiting"
          ? { status: "skipped", reason: "skipped_by_user" }
          : { status: "canceled" },
      );
      // Recorded first: an answer that lands in between no longer matches and is dropped.
      if (stopped) yield* FiberMap.remove(running, task.id);
    },
    Effect.mapError(toReviewError),
  );

  const handle: ImplementationReviews["Service"]["handle"] = Effect.fnUntraced(
    function* (event) {
      if (event.type === "subagent.updated") {
        const task = event.payload;
        if (task.review?.status !== "waiting" || !TERMINAL_TASK_STATUSES.has(task.status)) return;
        yield* settleInterrupted;
        yield* fork(task.id, reviewFinished({ threadId: task.threadId, taskId: task.id }), {
          onlyIfMissing: true,
        });
        return;
      }
      if (event.type !== "checkpoint.captured") return;
      const { lineage } = yield* projections.getThread(event.threadId);
      if (lineage.relationshipToParent !== "subagent" || lineage.parentThreadId === null) return;
      const { subagents } = yield* projections.getThreadRecords(
        lineage.parentThreadId,
        ["subagents"],
        { subagentChildThreadIds: [event.threadId] },
      );
      for (const task of subagents) {
        if (task.review?.snapshot === undefined || !isImplementationReviewResult(task.review)) {
          continue;
        }
        yield* recordStale(task, yield* inspect(task));
      }
    },
    (effect, event) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Could not follow an implementation review", {
            threadId: event.threadId,
            cause,
          }),
        ),
      ),
  );

  const run: ImplementationReviews["Service"]["run"] = Effect.fn("ImplementationReviews.run")(
    function* () {
      const reactions = yield* KeyedLock.makeRunner<ThreadId>();
      // The stream starts with the sweep, so a task that ends meanwhile is not missed.
      yield* forkParked(
        Effect.all(
          [
            settleInterrupted,
            Stream.runForEach(engine.streamDomainEvents, (event) =>
              event.type === "subagent.updated" || event.type === "checkpoint.captured"
                ? reactions.run(event.threadId, handle(event))
                : Effect.void,
            ),
          ],
          { concurrency: "unbounded", discard: true },
        ).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Implementation review event stream failed", { cause }),
          ),
        ),
      );
    },
  );

  return ImplementationReviews.of({ preview, start, stop, handle, run });
});

export const layer = Layer.effect(ImplementationReviews, make);
