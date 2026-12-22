import { assert, describe, it } from "@effect/vitest";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import {
  ComposerContextId,
  MessageId,
  type OrchestrationV2AppThread,
  type OrchestrationV2Run,
  ProviderInstanceId,
  type ReviewCommentContextRecord,
  RunId,
  type SentReviewComment,
  type ThreadId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as EventStore from "../orchestration-v2/EventStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { migrationManifest, runMigrations } from "../persistence/Migrations.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ThreadReviewComments from "./ThreadReviewComments.ts";

const layerStores = Layer.merge(EventStore.layer, ProjectionStore.layer).pipe(
  Layer.provideMerge(SqlitePersistence.layerMemory),
);
const layerEventSink = EventSink.layer.pipe(Layer.provideMerge(layerStores));
const layerTest = ThreadReviewComments.layer.pipe(
  Layer.provideMerge(layerEventSink),
  Layer.provideMerge(IdAllocator.layer),
);

const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };

const seedThread = Effect.gen(function* () {
  const ids = yield* IdAllocator.IdAllocatorV2;
  const eventSink = yield* EventSink.EventSinkV2;
  const now = yield* DateTime.now;
  const projectId = yield* ids.allocate.project({ fixtureName: "review-comments" });
  const threadId = yield* ids.allocate.thread({ fixtureName: "review-comments", projectId });
  const thread: OrchestrationV2AppThread = {
    createdBy: "user",
    creationSource: "web",
    id: threadId,
    projectId,
    title: "Review comments",
    providerInstanceId: modelSelection.instanceId,
    modelSelection,
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    branchPullRequest: null,
    activeOrderKey: null,
    activeProviderThreadId: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
    forkedFrom: null,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
  };
  yield* eventSink.write({
    events: [
      {
        id: yield* ids.allocate.event({ threadId }),
        type: "thread.created",
        threadId,
        occurredAt: now,
        payload: thread,
      },
    ],
  });
  return thread;
});

const comment = (
  id: string,
  overrides: Partial<ReviewCommentContextRecord> = {},
): ReviewCommentContextRecord => ({
  version: 1,
  contextId: ComposerContextId.make(id),
  label: "app.ts L2",
  kind: "review-comment",
  sectionId: "unstaged",
  sectionTitle: "Uncommitted",
  filePath: "src/app.ts",
  startIndex: 1,
  endIndex: 1,
  rangeLabel: "+2",
  text: `Fix ${id}`,
  diff: "@@ -0,0 +2,1 @@\n+const two = 2;",
  fenceLanguage: "diff",
  anchor: { basePath: "src/app.ts", repository: null, comparison: "[null,false]" },
  ...overrides,
});

let ordinal = 0;
const writeRun = Effect.fn("test.writeRun")(function* (
  threadId: ThreadId,
  name: string,
  fields: Pick<OrchestrationV2Run, "status"> & { readonly started: boolean },
) {
  const ids = yield* IdAllocator.IdAllocatorV2;
  const eventSink = yield* EventSink.EventSinkV2;
  const now = yield* DateTime.now;
  const id = RunId.make(name);
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const existing = (yield* projections.getThreadRecords(threadId, ["runs"])).runs.find(
    (run) => run.id === id,
  );
  yield* eventSink.write({
    events: [
      {
        id: yield* ids.allocate.event({ threadId }),
        type: existing ? "run.updated" : "run.created",
        threadId,
        runId: id,
        occurredAt: now,
        payload: {
          id,
          threadId,
          ordinal: existing?.ordinal ?? ++ordinal,
          providerInstanceId: modelSelection.instanceId,
          modelSelection,
          providerThreadId: null,
          userMessageId: MessageId.make(`message:${name}`),
          rootNodeId: null,
          activeAttemptId: null,
          status: fields.status,
          requestedAt: now,
          startedAt: fields.started ? now : null,
          completedAt: null,
          checkpointId: null,
          contextHandoffId: null,
        },
      },
    ],
  });
  return id;
});

const writeMessage = Effect.fn("test.writeMessage")(function* (
  threadId: ThreadId,
  name: string,
  runId: RunId,
  records: ReadonlyArray<ReviewCommentContextRecord>,
) {
  const ids = yield* IdAllocator.IdAllocatorV2;
  const eventSink = yield* EventSink.EventSinkV2;
  const now = yield* DateTime.now;
  yield* eventSink.write({
    events: [
      {
        id: yield* ids.allocate.event({ threadId }),
        type: "message.updated",
        threadId,
        runId,
        occurredAt: now,
        payload: {
          createdBy: "user",
          creationSource: "web",
          id: MessageId.make(name),
          threadId,
          runId,
          nodeId: null,
          role: "user",
          text: "Please fix these",
          context: { version: 1, records },
          attachments: [],
          streaming: false,
          createdAt: now,
          updatedAt: now,
        },
      },
    ],
  });
});

const list = (threadId: ThreadId) =>
  Effect.gen(function* () {
    const comments = yield* ThreadReviewComments.ThreadReviewComments;
    return Option.getOrThrow(yield* comments.subscribe({ threadId }).pipe(Stream.runHead));
  });

const summary = (comments: ReadonlyArray<SentReviewComment>) =>
  comments.map(
    ({ record, runId, runFinished, resolved }) =>
      `${record.contextId} ${runId} ${runFinished ? "finished" : "running"} ${resolved ? "resolved" : "open"}`,
  );

describe("ThreadReviewComments", () => {
  it.effect("lists only comments that reached the agent", () =>
    Effect.gen(function* () {
      const { id: threadId } = yield* seedThread;
      const other = yield* seedThread;
      const cases = [
        ["queued", { status: "queued", started: false }],
        ["preparing", { status: "preparing", started: false }],
        ["starting", { status: "starting", started: false }],
        ["cancelled-in-queue", { status: "cancelled", started: false }],
        ["rolled-back", { status: "rolled_back", started: true }],
        ["restarting", { status: "starting", started: true }],
        ["running", { status: "running", started: true }],
        ["waiting", { status: "waiting", started: true }],
        ["completed", { status: "completed", started: true }],
        ["interrupted", { status: "interrupted", started: true }],
        ["failed", { status: "failed", started: true }],
        ["stopped", { status: "cancelled", started: true }],
      ] as const;
      for (const [name, run] of cases) {
        const runId = yield* writeRun(threadId, name, run);
        yield* writeMessage(threadId, `message:${name}`, runId, [comment(name)]);
        yield* TestClock.adjust("1 second");
      }
      const otherRun = yield* writeRun(other.id, "other", { status: "completed", started: true });
      yield* writeMessage(other.id, "message:other", otherRun, [comment("other")]);

      assert.deepStrictEqual(summary(yield* list(threadId)), [
        "restarting restarting running open",
        "running running running open",
        "waiting waiting running open",
        "completed completed finished open",
        "interrupted interrupted finished open",
        "failed failed finished open",
        "stopped stopped finished open",
      ]);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("skips comments that no changing diff can follow", () =>
    Effect.gen(function* () {
      const { id: threadId } = yield* seedThread;
      const runId = yield* writeRun(threadId, "run", { status: "running", started: true });
      const { anchor: _, ...unanchored } = comment("unanchored");
      yield* writeMessage(threadId, "message", runId, [unanchored, comment("anchored")]);

      const [only, ...rest] = yield* list(threadId);
      assert.deepStrictEqual(rest, []);
      assert.deepStrictEqual(only?.record, comment("anchored"));
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("follows a message to the run it was steered into", () =>
    Effect.gen(function* () {
      const { id: threadId } = yield* seedThread;
      const active = yield* writeRun(threadId, "active", { status: "running", started: true });
      const queued = yield* writeRun(threadId, "queued", { status: "queued", started: false });
      yield* writeMessage(threadId, "message", queued, [comment("steered")]);
      assert.deepStrictEqual(yield* list(threadId), []);

      yield* writeRun(threadId, "queued", { status: "cancelled", started: false });
      yield* writeMessage(threadId, "message", active, [comment("steered")]);
      assert.deepStrictEqual(summary(yield* list(threadId)), ["steered active running open"]);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("keeps one entry, and its resolution, when a comment is sent again", () =>
    Effect.gen(function* () {
      const comments = yield* ThreadReviewComments.ThreadReviewComments;
      const { id: threadId } = yield* seedThread;
      const contextId = ComposerContextId.make("again");
      const first = yield* writeRun(threadId, "first", { status: "failed", started: true });
      yield* writeMessage(threadId, "message:first", first, [comment("again")]);
      yield* comments.setResolved({ threadId, contextId, resolved: true });

      const second = yield* writeRun(threadId, "second", { status: "running", started: true });
      yield* writeMessage(threadId, "message:second", second, [comment("again")]);
      assert.deepStrictEqual(summary(yield* list(threadId)), ["again second running resolved"]);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("shows every subscriber each change, and only changes", () =>
    Effect.gen(function* () {
      const comments = yield* ThreadReviewComments.ThreadReviewComments;
      const { id: threadId } = yield* seedThread;
      const contextId = ComposerContextId.make("shared");
      const watch = comments
        .subscribe({ threadId })
        .pipe(Stream.map(summary), Stream.toQueue({ capacity: 16 }));
      const desktop = yield* watch;
      const laptop = yield* watch;
      const next = Effect.all([Queue.take(desktop), Queue.take(laptop)]);
      const both = (...lines: ReadonlyArray<string>) => [lines, lines];
      assert.deepStrictEqual(yield* next, both());

      const runId = yield* writeRun(threadId, "run", { status: "running", started: true });
      yield* writeMessage(threadId, "message", runId, [comment("shared")]);
      assert.deepStrictEqual(yield* next, both("shared run running open"));

      yield* writeRun(threadId, "run", { status: "completed", started: true });
      assert.deepStrictEqual(yield* next, both("shared run finished open"));

      yield* comments.setResolved({ threadId, contextId, resolved: true });
      assert.deepStrictEqual(yield* next, both("shared run finished resolved"));

      yield* comments.setResolved({ threadId, contextId, resolved: true });
      yield* comments.setResolved({ threadId, contextId, resolved: false });
      assert.deepStrictEqual(yield* next, both("shared run finished open"));
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
  );

  it.effect("refuses comments the thread did not send, and deleted threads", () =>
    Effect.gen(function* () {
      const comments = yield* ThreadReviewComments.ThreadReviewComments;
      const ids = yield* IdAllocator.IdAllocatorV2;
      const eventSink = yield* EventSink.EventSinkV2;
      const thread = yield* seedThread;
      const threadId = thread.id;
      const queued = yield* writeRun(threadId, "queued", { status: "queued", started: false });
      yield* writeMessage(threadId, "message:queued", queued, [comment("queued")]);
      const sent = yield* writeRun(threadId, "sent", { status: "completed", started: true });
      yield* writeMessage(threadId, "message:sent", sent, [comment("sent")]);
      const resolve = (id: string) =>
        comments
          .setResolved({ threadId, contextId: ComposerContextId.make(id), resolved: true })
          .pipe(Effect.flip);

      assert.strictEqual((yield* resolve("queued")).reason, "not_found");
      const now = yield* DateTime.now;
      yield* eventSink.write({
        events: [
          {
            id: yield* ids.allocate.event({ threadId }),
            type: "thread.deleted",
            threadId,
            occurredAt: now,
            payload: { ...thread, deletedAt: now },
          },
        ],
      });
      assert.strictEqual((yield* resolve("sent")).reason, "not_found");
      assert.deepStrictEqual(yield* list(threadId), []);
    }).pipe(Effect.provide(layerTest)),
  );
});

describe("the review comment table", () => {
  it.effect("survives restarts and leaves later migrations to run", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const [last] = migrationManifest.at(-1)!;
      yield* runMigrations({ toMigrationInclusive: last - 1 });
      const recorded = sql`SELECT * FROM effect_sql_migrations ORDER BY migration_id`;
      const before = yield* recorded;

      yield* ThreadReviewComments.ensureTable;
      yield* sql`
        INSERT INTO loopy_thread_review_comments (thread_id, context_id, resolved_at)
        VALUES ('thread', 'comment', '2026-01-01T00:00:00.000Z')
      `;
      yield* ThreadReviewComments.ensureTable;
      assert.deepStrictEqual(yield* recorded, before);

      assert.deepStrictEqual(
        (yield* runMigrations()).map(([id]) => id),
        [last],
      );
      yield* ThreadReviewComments.ensureTable;
      assert.deepStrictEqual(yield* sql`SELECT * FROM loopy_thread_review_comments`, [
        {
          thread_id: "thread",
          context_id: "comment",
          resolved_at: "2026-01-01T00:00:00.000Z",
        },
      ]);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );
});
