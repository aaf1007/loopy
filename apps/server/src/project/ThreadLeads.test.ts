import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Bots from "../bots/BotService.ts";
import * as Launch from "../orchestration-v2/ThreadLaunchService.ts";
import * as Threads from "../orchestration-v2/ThreadManagementService.ts";
import * as Providers from "../provider/testUtils/providerRegistryMock.ts";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  EventId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type OrchestrationV2AppThread,
  type ThreadLeadWrite,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { ServerEnvironmentIdentity } from "../environment/ServerEnvironment.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as EventStore from "../orchestration-v2/EventStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import { ManagedProjectFolders } from "./ManagedProjectFolders.ts";
import * as ThreadLeads from "./ThreadLeads.ts";

const environmentId = EnvironmentId.make("host");
const projectId = ProjectId.make("project");
const thread = (id: string) => ({ environmentId, threadId: ThreadId.make(id) });
const services = Layer.merge(
  EventSink.layer.pipe(Layer.provideMerge(Layer.merge(EventStore.layer, ProjectionStore.layer))),
  ThreadLeads.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        NodeCrypto.layer,
        Layer.mock(Bots.BotService)({}),
        Layer.mock(Launch.ThreadLaunchService)({}),
        Layer.mock(Threads.ThreadManagementService)({}),
        Providers.layer(),
        Layer.succeed(ServerEnvironmentIdentity, {
          getEnvironmentId: Effect.succeed(environmentId),
        }),
        Layer.mock(ManagedProjectFolders)({
          namedProjectsRoot: "/projects",
          scratchRoot: Effect.succeedSome("/scratch"),
        }),
      ),
    ),
  ),
);
const layer = services.pipe(Layer.provideMerge(Sqlite.layerMemory));

const create = (id: string, overrides: Partial<OrchestrationV2AppThread> = {}) => {
  const { threadId } = thread(id);
  const now = DateTime.makeUnsafe("2026-01-01T00:00:00Z");
  const providerInstanceId = ProviderInstanceId.make("codex");
  return {
    id: EventId.make("create-" + id),
    type: "thread.created" as const,
    threadId,
    occurredAt: now,
    payload: {
      id: threadId,
      projectId,
      title: id,
      createdBy: "user",
      creationSource: "web",
      providerInstanceId,
      modelSelection: { instanceId: providerInstanceId, model: "gpt-5" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: "feature",
      worktreePath: null,
      activeProviderThreadId: null,
      lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
      forkedFrom: null,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      deletedAt: null,
      settledOverride: null,
      settledAt: null,
      lastVisitedAt: null,
      ...overrides,
    } satisfies OrchestrationV2AppThread,
  };
};
const promote = (id: string, links: string[], expectedRevision = 0): ThreadLeadWrite => ({
  thread: thread(id),
  projectId,
  expectedRevision,
  change: { type: "promote", goal: "Ship", links: links.map(thread) },
});

const setup = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const sink = yield* EventSink.EventSinkV2;
  const service = yield* ThreadLeads.ThreadLeads;
  yield* sql`INSERT INTO projection_projects(project_id,title,workspace_root,scripts_json,created_at,updated_at)
    VALUES ('project','Project','/project','[]','2026-01-01','2026-01-01'),
           ('other','Other','/other','[]','2026-01-01','2026-01-01'),
           ('scratch','Scratch','/scratch','[]','2026-01-01','2026-01-01')`;
  yield* sink.write({ events: ["a", "b", "c", "d"].map((id) => create(id)) });
  const snapshot = service.subscribe.pipe(Stream.runHead, Effect.map(Option.getOrThrow));
  return { sql, sink, ...service, snapshot };
});

it.effect(
  "keeps conversation records untouched across edit, completion, reopening, stop and re-promotion",
  () =>
    Effect.gen(function* () {
      const { sql, write, snapshot } = yield* setup;
      const read = sql`SELECT * FROM orchestration_v2_projection_threads ORDER BY thread_id`;
      const before = yield* read;
      const original = promote("a", ["b", "c"]);
      yield* write(original);
      assert.equal((yield* write(original).pipe(Effect.flip)).reason, "conflict");
      yield* write({
        ...original,
        expectedRevision: 1,
        change: { type: "edit", goal: "Release", links: [thread("c")] },
      });
      yield* write({ ...original, expectedRevision: 2, change: { type: "complete" } });
      assert.deepEqual((yield* snapshot).leads, [
        {
          threadId: thread("a").threadId,
          projectId,
          goal: "Release",
          revision: 3,
          completed: true,
          linkedThreadIds: [thread("c").threadId],
        },
      ]);
      yield* write({ ...original, expectedRevision: 3, change: { type: "reopen" } });
      assert.isFalse((yield* snapshot).leads[0]!.completed);
      yield* write({ ...original, expectedRevision: 4, change: { type: "stop" } });
      assert.deepEqual((yield* snapshot).leads, []);
      assert.equal((yield* write(original).pipe(Effect.flip)).reason, "conflict");
      yield* write(promote("a", [], 5));
      assert.deepEqual((yield* snapshot).leads[0]!.linkedThreadIds, []);
      assert.deepEqual(yield* read, before);
    }).pipe(Effect.provide(layer)),
);

it.effect("serializes competing edits and rejects cycles, duplicate owners and stale writes", () =>
  Effect.gen(function* () {
    const { write, snapshot } = yield* setup;
    yield* write(promote("a", []));
    yield* write(promote("b", [], 1));
    const edits = ["a", "b"].map((id, index) =>
      write({
        ...promote(id, [], index + 1),
        change: { type: "edit", goal: "Ship", links: [thread("c")] },
      }).pipe(Effect.result),
    );
    const outcomes = yield* Effect.all(edits, { concurrency: "unbounded" });
    assert.equal(outcomes.filter((r) => r._tag === "Success").length, 1);
    const state = yield* snapshot;
    assert.equal(state.leads.flatMap((l) => l.linkedThreadIds).length, 1);
    for (const request of [promote("c", [], 3), promote("d", ["a"], 3), promote("d", ["b"], 3)]) {
      assert.equal((yield* write(request).pipe(Effect.flip)).reason, "conflict");
    }
    assert.deepEqual(yield* snapshot, state);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "rejects wrong hosts, missing, self, duplicate, Home, nested, scratch and other-project endpoints",
  () =>
    Effect.gen(function* () {
      const { sink, write, snapshot } = yield* setup;
      yield* sink.write({
        events: [
          create("other", { projectId: ProjectId.make("other") }),
          create("scratch", { projectId: ProjectId.make("scratch") }),
          create("home", {
            bot: {
              id: "e9208c55-50de-4df6-a27f-00ef90b79fab",
              home: true,
              revision: 1,
              projectId: null,
            },
          }),
          create("remote-agent", {
            delegatedFrom: {
              environmentId: EnvironmentId.make("remote"),
              threadId: thread("upstream").threadId,
              title: "Parent",
            },
          }),
          create("child", {
            lineage: {
              rootThreadId: thread("a").threadId,
              parentThreadId: thread("a").threadId,
              relationshipToParent: "subagent",
            },
          }),
        ],
      });
      for (const id of ["missing", "a", "home", "child", "remote-agent", "other", "scratch"]) {
        assert.equal((yield* write(promote("a", [id])).pipe(Effect.flip)).reason, "unavailable");
      }
      const remote = { ...thread("b"), environmentId: EnvironmentId.make("remote") };
      for (const request of [
        promote("a", ["b", "b"]),
        { ...promote("scratch", []), projectId: ProjectId.make("scratch") },
        { ...promote("a", []), thread: remote },
        { ...promote("a", []), change: { type: "promote" as const, goal: "Hi", links: [remote] } },
      ]) {
        assert.equal((yield* write(request).pipe(Effect.flip)).reason, "unavailable");
      }
      assert.deepEqual(yield* snapshot, { revision: 0, leads: [] });
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "publishes committed archive and deletion to an already connected reader and rejects late edits",
  () =>
    Effect.gen(function* () {
      const { sink, write, subscribe } = yield* setup;
      yield* write(promote("a", ["b", "c"]));
      const results = yield* subscribe.pipe(
        Stream.take(3),
        Stream.tap((state) =>
          Effect.gen(function* () {
            if (state.revision === 3) return;
            const event = create(state.revision === 1 ? "b" : "a");
            const archive = state.revision === 1;
            if (!archive)
              assert.equal(
                (yield* write({ ...promote("a", [], 1), change: { type: "complete" } }).pipe(
                  Effect.flip,
                )).reason,
                "conflict",
              );
            yield* sink.write({
              events: [
                {
                  ...event,
                  id: EventId.make("remove-" + event.threadId),
                  type: archive ? "thread.archived" : "thread.deleted",
                  payload: {
                    ...event.payload,
                    ...(archive
                      ? { archivedAt: event.occurredAt }
                      : { deletedAt: event.occurredAt }),
                  },
                },
              ],
            });
          }),
        ),
        Stream.runCollect,
      );
      assert.deepEqual(
        results.map((state) => state.leads.map((lead) => lead.linkedThreadIds.map(String))),
        [[["b", "c"]], [["c"]], []],
      );
      yield* write(promote("c", [], 3));
    }).pipe(Effect.provide(layer)),
);

it.effect("restores only authorized membership after reopening the database", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = yield* fs.makeTempDirectoryScoped({ prefix: "thread-leads-" });
    const database = Sqlite.layerFromPath(path.join(directory, "statev2.sqlite"));
    const persistent = services.pipe(Layer.provideMerge(database));
    yield* Effect.gen(function* () {
      const { write, sql } = yield* setup;
      yield* write(promote("a", ["b", "c"]));
      yield* sql`UPDATE orchestration_v2_projection_threads SET title='Renamed' WHERE thread_id='b'`;
      yield* sql`UPDATE orchestration_v2_projection_threads SET project_id='other' WHERE thread_id='c'`;
    }).pipe(Effect.provide(persistent));
    yield* Effect.gen(function* () {
      const service = yield* ThreadLeads.ThreadLeads;
      const read = service.read;
      const state = yield* read;
      assert.deepEqual(state.leads[0]?.linkedThreadIds, [thread("b").threadId]);
      assert.equal(state.leads[0]?.goal, "Ship");
      const stale = yield* service
        .write({
          ...promote("a", [], 1),
          change: { type: "edit", goal: "Stale", links: [thread("c")] },
        })
        .pipe(Effect.flip);
      assert.equal(stale.reason, "unavailable");
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE orchestration_v2_projection_threads SET archived_at='2026-02-01' WHERE thread_id='a'`;
      assert.deepEqual((yield* read).leads, []);
    }).pipe(Effect.provide(persistent));
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("retiring a project removes its roles and links even if it is later restored", () =>
  Effect.gen(function* () {
    const { sink, snapshot, write } = yield* setup;
    yield* write(promote("a", ["b"]));
    yield* write(promote("c", ["d"], 1));
    const at = "2026-01-04T00:00:00.000Z";
    for (const state of ["archive", "restore"]) {
      const commandId = CommandId.make(state);
      yield* sink.commitProjectCommand({
        commandId,
        projectId,
        commandType: "project.meta.update",
        acceptedAt: DateTime.makeUnsafe(at),
        event: {
          eventId: EventId.make(state),
          commandId,
          causationEventId: null,
          correlationId: null,
          metadata: {},
          aggregateKind: "project",
          aggregateId: projectId,
          occurredAt: at,
          type: "project.meta-updated",
          payload: { projectId, archivedAt: state === "archive" ? at : null, updatedAt: at },
        },
      });
      assert.deepEqual(yield* snapshot, { revision: 3, leads: [] });
    }
    yield* write(promote("b", ["a", "c", "d"], 3));
    assert.equal((yield* snapshot).leads.length, 1);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "keeps the assigned run across edits and excludes unconfirmed launches from navigation",
  () =>
    Effect.gen(function* () {
      const { sql, write, read } = yield* setup;
      yield* write(promote("a", ["b", "c"]));
      const assignment = {
        requestId: "4fd566b0-facc-4512-bbed-3ac7f4bf90d8",
        task: "Inspect navigation",
        bot: null,
        instanceId: ProviderInstanceId.make("codex"),
        model: "gpt-5",
      };
      yield* sql`INSERT INTO thread_lead_launches VALUES (${assignment.requestId}, 'a', 'approved')`;
      yield* sql`UPDATE thread_lead_links SET worker_json = ${JSON.stringify(assignment)}`;
      yield* sql`UPDATE thread_lead_links SET run_id = 'original' WHERE thread_id = 'b'`;
      yield* sql`INSERT INTO orchestration_v2_projection_runs
      (run_id,thread_id,ordinal,provider,status,requested_at,payload_json) VALUES
      ('original','b',1,'codex','failed','2026-01-01','{}'),
      ('later','b',2,'codex','completed','2026-01-02','{}')`;
      const lead = (yield* read).leads[0]!;
      assert.deepEqual(lead.linkedThreadIds, [thread("b").threadId]);
      assert.deepEqual(lead.workers, [
        {
          ...assignment,
          threadId: thread("b").threadId,
          runId: RunId.make("original"),
          status: "failed",
        },
        { ...assignment, threadId: null, runId: null, status: null },
      ]);
      yield* write({
        ...promote("a", [], 1),
        change: { type: "edit", goal: "Check again", links: [thread("b"), thread("d")] },
      });
      assert.deepEqual((yield* read).leads[0]?.workers, lead.workers?.slice(0, 1));
      yield* write({ ...promote("a", [], 2), change: { type: "stop" } });
      assert.deepEqual(yield* sql`SELECT * FROM thread_lead_launches`, []);
      assert.lengthOf(yield* sql`SELECT * FROM orchestration_v2_projection_runs`, 2);
    }).pipe(Effect.provide(layer)),
);
