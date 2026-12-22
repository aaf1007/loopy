import {
  OrchestrationV2RunStatus,
  type OrchestrationV2StoredEvent,
  ReviewCommentContextRecord,
  RunId,
  type SentReviewComment,
  SentReviewCommentError,
  type SentReviewCommentsInput,
  type SetReviewCommentResolvedInput,
  type ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as EventSink from "../orchestration-v2/EventSink.ts";

const storageError = (cause: unknown) =>
  new SentReviewCommentError({ reason: "storage_failed", cause });

const decodeRows = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      record: Schema.fromJsonString(ReviewCommentContextRecord),
      runId: RunId,
      status: OrchestrationV2RunStatus,
      resolvedAt: Schema.NullOr(Schema.String),
    }),
  ),
);

export class ThreadReviewComments extends Context.Service<
  ThreadReviewComments,
  {
    /** The diff comments the thread's messages took to the agent: now, then after each change. */
    readonly subscribe: (
      input: SentReviewCommentsInput,
    ) => Stream.Stream<ReadonlyArray<SentReviewComment>, SentReviewCommentError>;
    readonly setResolved: (
      input: SetReviewCommentResolvedInput,
    ) => Effect.Effect<void, SentReviewCommentError>;
  }
>()("t3/review/ThreadReviewComments") {}

/**
 * Made here rather than by a numbered migration: upstream owns those numbers, and one of this
 * fork's own would either take the id of an upstream migration or make the migrator skip it.
 * The comments themselves stay in the thread's messages.
 */
export const ensureTable = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE IF NOT EXISTS loopy_thread_review_comments (
      thread_id TEXT NOT NULL,
      context_id TEXT NOT NULL,
      resolved_at TEXT NOT NULL,
      PRIMARY KEY (thread_id, context_id)
    ) WITHOUT ROWID
  `;
});

const ACTIVE_RUN_STATUSES = new Set<OrchestrationV2RunStatus>(["starting", "running", "waiting"]);

const changesList = ({ event }: OrchestrationV2StoredEvent) =>
  event.type === "run.created" ||
  event.type === "run.updated" ||
  event.type === "thread.deleted" ||
  (event.type === "message.updated" && event.payload.role === "user");

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const eventSink = yield* EventSink.EventSinkV2;
  const resolutions = yield* PubSub.unbounded<ThreadId>();
  yield* ensureTable;

  const list = Effect.fn("ThreadReviewComments.list")(function* (threadId: ThreadId) {
    // A run keeps `startedAt` once the provider had it, so a message cancelled in the queue stays out.
    const rows = yield* sql`
      SELECT record.value AS "record", run.run_id AS "runId", run.status AS "status",
        resolution.resolved_at AS "resolvedAt"
      FROM orchestration_v2_projection_threads AS thread
      CROSS JOIN orchestration_v2_projection_messages AS message
        ON message.thread_id = thread.thread_id
      CROSS JOIN orchestration_v2_projection_runs AS run ON run.run_id = message.run_id
      CROSS JOIN json_each(message.payload_json, '$.context.records') AS record
      LEFT JOIN loopy_thread_review_comments AS resolution
        ON resolution.thread_id = message.thread_id
        AND resolution.context_id = json_extract(record.value, '$.contextId')
      WHERE thread.thread_id = ${threadId}
        AND thread.deleted_at IS NULL
        AND message.role = 'user'
        AND run.status NOT IN ('queued', 'preparing', 'rolled_back')
        AND json_extract(run.payload_json, '$.startedAt') IS NOT NULL
        AND json_extract(record.value, '$.kind') = 'review-comment'
        AND json_extract(record.value, '$.anchor') IS NOT NULL
      ORDER BY message.created_at, message.message_id, record.key
    `.pipe(Effect.flatMap(decodeRows), Effect.mapError(storageError));
    // A message sent again carries the same comments, which then belong to its run.
    const comments = new Map<string, SentReviewComment>();
    for (const { record, runId, status, resolvedAt } of rows) {
      comments.set(record.contextId, {
        record,
        runId,
        runFinished: !ACTIVE_RUN_STATUSES.has(status),
        resolved: resolvedAt !== null,
      });
    }
    return [...comments.values()];
  });

  const subscribe: ThreadReviewComments["Service"]["subscribe"] = ({ threadId }) =>
    Stream.unwrap(
      Effect.gen(function* () {
        // Both start before the first read, so no change falls between it and them.
        const resolved = yield* PubSub.subscribe(resolutions);
        const afterSequence = yield* eventSink
          .latestSequence({ threadId })
          .pipe(Effect.mapError(storageError));
        const changes = Stream.merge(
          Stream.fromSubscription(resolved).pipe(Stream.filter((changed) => changed === threadId)),
          eventSink
            .stream({ threadId, afterSequence })
            .pipe(Stream.filter(changesList), Stream.mapError(storageError)),
        );
        return Stream.concat(Stream.make(undefined), changes).pipe(
          Stream.buffer({ capacity: 1, strategy: "sliding" }),
          Stream.mapEffect(() => list(threadId)),
          Stream.changesWith((previous, next) => Equal.equals(previous, next)),
        );
      }),
    );

  const setResolved = Effect.fn("ThreadReviewComments.setResolved")(function* ({
    threadId,
    contextId,
    resolved,
  }: SetReviewCommentResolvedInput) {
    const comments = yield* list(threadId);
    if (!comments.some(({ record }) => record.contextId === contextId)) {
      return yield* new SentReviewCommentError({ reason: "not_found" });
    }
    const resolvedAt = DateTime.formatIso(yield* DateTime.now);
    yield* (
      resolved
        ? sql`
            INSERT INTO loopy_thread_review_comments (thread_id, context_id, resolved_at)
            VALUES (${threadId}, ${contextId}, ${resolvedAt})
            ON CONFLICT DO NOTHING
          `
        : sql`
            DELETE FROM loopy_thread_review_comments
            WHERE thread_id = ${threadId} AND context_id = ${contextId}
          `
    ).pipe(Effect.mapError(storageError));
    yield* PubSub.publish(resolutions, threadId);
  });

  return ThreadReviewComments.of({ subscribe, setResolved });
});

export const layer = Layer.effect(ThreadReviewComments, make);
