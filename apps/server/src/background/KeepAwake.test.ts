import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, expect, it } from "@effect/vitest";
import { CommandId, EventId, ProjectId } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Queue from "effect/Queue";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import { PersistenceSqlError } from "../persistence/Errors.ts";
import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as KeepAwake from "./KeepAwake.ts";

const eventStoreLayer = OrchestrationEventStore.layer.pipe(
  Layer.provideMerge(SqlitePersistence.layerMemory),
);

describe("KeepAwake.holdWhileWanted", () => {
  it.effect("keeps one hold across a gap shorter than the grace and releases after it", () =>
    Effect.gen(function* () {
      const wanted = yield* Queue.unbounded<boolean>();
      const transitions = yield* Queue.unbounded<"held" | "released">();
      const hold = Effect.acquireRelease(Queue.offer(transitions, "held"), () =>
        Queue.offer(transitions, "released"),
      ).pipe(Effect.andThen(Effect.never), Effect.scoped);
      yield* KeepAwake.holdWhileWanted(Stream.fromQueue(wanted), hold, "60 seconds").pipe(
        Effect.forkScoped,
      );

      yield* Queue.offer(wanted, true);
      expect(yield* Queue.take(transitions)).toBe("held");

      yield* Queue.offer(wanted, false);
      yield* TestClock.adjust("30 seconds");
      yield* Queue.offer(wanted, true);
      yield* TestClock.adjust("120 seconds");
      expect(yield* Queue.size(transitions)).toBe(0);

      yield* Queue.offer(wanted, false);
      yield* TestClock.adjust("120 seconds");
      expect(yield* Queue.take(transitions)).toBe("released");
      expect(yield* Queue.size(transitions)).toBe(0);
    }),
  );
});

describe("KeepAwake.layer", () => {
  const projectCreated = (n: number) => {
    const now = "2026-12-19T00:00:00.000Z";
    const projectId = ProjectId.make(`project-${n}`);
    return {
      type: "project.created" as const,
      eventId: EventId.make(`event-${n}`),
      aggregateKind: "project" as const,
      aggregateId: projectId,
      occurredAt: now,
      commandId: CommandId.make(`command-${n}`),
      causationEventId: null,
      correlationId: CommandId.make(`command-${n}`),
      metadata: {},
      payload: {
        projectId,
        title: `Project ${n}`,
        workspaceRoot: `/tmp/project-${n}`,
        defaultModelSelection: null,
        scripts: [],
        createdAt: now,
        updatedAt: now,
      },
    };
  };

  // An inhibitor that holds as soon as it starts and never exits by itself.
  const inhibitor = ChildProcessSpawner.make(() =>
    Effect.succeed(
      ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(1),
        exitCode: Effect.never,
        isRunning: Effect.succeed(true),
        kill: () => Effect.void,
        unref: Effect.succeed(Effect.void),
        stdin: Sink.drain,
        stdout: Stream.encodeText(Stream.make("\n")).pipe(Stream.concat(Stream.never)),
        stderr: Stream.empty,
        all: Stream.empty,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
      }),
    ),
  );

  type EventStore = OrchestrationEventStore.OrchestrationEventStore["Service"];
  /** The layer on a Mac, reading events through `events`, with its logs by level. */
  const keepAwake = (
    events: (
      store: EventStore,
    ) => Pick<EventStore, "latestApplicationSequence" | "streamApplicationEvents">,
  ) =>
    Effect.gen(function* () {
      const warnings = yield* Queue.unbounded<string>();
      const infos = yield* Queue.unbounded<string>();
      const store = yield* OrchestrationEventStore.OrchestrationEventStore;
      const layer = KeepAwake.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            ServerSettings.layerTest({ keepAwakeWhileAgentsWork: true }),
            Layer.succeed(OrchestrationEventStore.OrchestrationEventStore, {
              ...store,
              ...events(store),
            }),
            Layer.succeed(SqlClient.SqlClient, yield* SqlClient.SqlClient),
            Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, inhibitor),
            NodeServices.layer,
          ),
        ),
        Layer.provide(Layer.succeed(HostProcess.Platform, "darwin")),
        Layer.provide(
          Logger.layer(
            [
              Logger.make(({ logLevel, message }) => {
                const text = String([message].flat()[0]);
                if (logLevel === "Warn") Queue.offerUnsafe(warnings, text);
                if (logLevel === "Info") Queue.offerUnsafe(infos, text);
              }),
            ],
            { mergeWithExisting: false },
          ),
        ),
      );
      return { layer, warnings, infos };
    });

  it.effect("stops quietly when the server shuts down while an agent works", () =>
    Effect.gen(function* () {
      const store = yield* OrchestrationEventStore.OrchestrationEventStore;
      yield* store.appendProjectEvent(projectCreated(1));
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        INSERT INTO orchestration_v2_projection_runs
          (run_id, thread_id, ordinal, provider, status, requested_at, payload_json)
        VALUES ('run-1', 'thread-1', 1, 'codex', 'running', '2026-12-19T00:00:00.000Z', '{}')
      `;
      const delivered = yield* Queue.unbounded<number>();
      const { layer, warnings, infos } = yield* keepAwake((real) => ({
        // Starting before the first event replays it.
        latestApplicationSequence: Effect.succeed(0),
        streamApplicationEvents: (input) =>
          real
            .streamApplicationEvents(input)
            .pipe(Stream.tap((event) => Queue.offer(delivered, event.sequence))),
      }));
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(layer);
          // The replayed event shows the subscription is open; the published one, its live tail.
          yield* Queue.take(delivered);
          yield* store.publishCommitted([yield* store.appendProjectEvent(projectCreated(2))]);
          yield* Queue.take(delivered);
          assert.strictEqual(yield* Queue.take(infos), "keep-awake holding sleep inhibitor");
        }),
      );
      assert.deepStrictEqual(yield* Queue.clear(infos), ["keep-awake released sleep inhibitor"]);
      assert.deepStrictEqual(yield* Queue.clear(warnings), []);
    }).pipe(Effect.provide(eventStoreLayer)),
  );

  it.effect("still warns when the run event stream fails", () =>
    Effect.gen(function* () {
      let subscriptions = 0;
      const { layer, warnings } = yield* keepAwake((real) => ({
        latestApplicationSequence: real.latestApplicationSequence,
        streamApplicationEvents: () =>
          subscriptions++ === 0
            ? Stream.fail(new PersistenceSqlError({ operation: "test", detail: "disk I/O error" }))
            : Stream.never,
      }));
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(layer);
          assert.strictEqual(yield* Queue.take(warnings), "keep-awake run event stream failed");
        }),
      );
      assert.deepStrictEqual(yield* Queue.clear(warnings), []);
    }).pipe(Effect.provide(eventStoreLayer)),
  );
});
