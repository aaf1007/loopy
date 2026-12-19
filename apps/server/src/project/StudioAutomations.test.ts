import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  studioWorkflowName,
  type ServerProvider,
  type StudioAutomation,
  type StudioGraph,
  type StudioRunRef,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { runMigrations } from "../persistence/Migrations.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { Issue, unavailable, WorkflowForge } from "../workflows/WorkflowForge.ts";
import * as Workflows from "../workflows/Workflows.ts";
import * as WorkspaceFileSystem from "../workspace/WorkspaceFileSystem.ts";
import * as ProjectService from "./ProjectService.ts";
import * as StudioAutomations from "./StudioAutomations.ts";
import * as StudioStorage from "./StudioStorage.ts";

const projectId = ProjectId.make("one");
const codex: ServerProvider = {
  instanceId: ProviderInstanceId.make("codex"),
  driver: ProviderDriverKind.make("codex"),
  enabled: true,
  installed: true,
  status: "ready",
  auth: { status: "authenticated" },
  version: null,
  checkedAt: "2026-12-01T00:00:00Z",
  models: [],
  slashCommands: [],
  skills: [],
};
const graphFor = (automation: StudioAutomation, text = "Audit the code"): StudioGraph => ({
  nodes: [
    {
      id: "start",
      kind: "trigger",
      name: "Start",
      text: "Look for problems",
      detail: "",
      first: "",
      second: "",
      position: { x: 0, y: 0 },
      settings: { kind: "trigger", on: "manual", automation },
    },
    {
      id: "audit",
      kind: "agent",
      name: "Audit",
      text,
      detail: "",
      first: "",
      second: "",
      position: { x: 200, y: 0 },
      settings: {
        kind: "agent",
        fresh: false,
        model: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" },
      },
    },
  ],
  links: [{ from: "start", port: "next", to: "audit" }],
});
const hourly: StudioAutomation = { type: "schedule", schedule: { type: "interval", minutes: 60 } };
const decodeIssue = Schema.decodeUnknownSync(Issue);
const issueAt = (key: string, createdAt: string) =>
  decodeIssue({
    projectId: "one",
    projectTitle: "Loopy",
    tracker: "github",
    host: "github.com",
    scope: "me/app",
    key,
    displayKey: `#${key}`,
    title: `Issue ${key}`,
    url: `https://github.com/me/app/issues/${key}`,
    author: null,
    state: { name: "open", category: "open" },
    createdAt,
    updatedAt: createdAt,
    closedAt: null,
    assignees: [],
    labels: [],
    commentCount: 0,
  });

/** One database file, so a second service built on it is the server after a restart. */
const world = Effect.fnUntraced(function* () {
  const filename = yield* (yield* FileSystem.FileSystem).makeTempFileScoped();
  // The engine's own key rule: a second start under a key is the run already there.
  const runs = new Map<string, string>();
  const started: StudioRunRef[] = [];
  const issues: Issue[] = [];
  const providers = [codex];
  const service = StudioAutomations.layerService.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.mock(ProjectService.ProjectService)({
          getById: () =>
            Effect.succeedSome({
              id: projectId,
              title: "Loopy",
              workspaceRoot: "/one",
              defaultModelSelection: null,
              scripts: [],
              createdAt: "2026-12-01T00:00:00.000Z",
              updatedAt: "2026-12-01T00:00:00.000Z",
              deletedAt: null,
            }),
        }),
        Layer.mock(ProviderRegistry.ProviderRegistry)({ getProviders: Effect.succeed(providers) }),
        Layer.mock(ThreadManagement.ThreadManagementService)({}),
        Layer.mock(WorkspaceFileSystem.WorkspaceFileSystem)({}),
        Layer.mock(Workflows.Workflows)({
          start: (_workflow, input, { idempotencyKey }) =>
            Effect.sync(() => {
              const known = runs.get(idempotencyKey);
              if (known) return { runId: known };
              started.push(input as StudioRunRef);
              const runId = "run" + started.length;
              runs.set(idempotencyKey, runId);
              return { runId };
            }),
        }),
        Layer.succeed(
          WorkflowForge,
          WorkflowForge.of({
            ...unavailable,
            issues: { ...unavailable.issues, list: () => Effect.sync(() => [...issues]) },
          }),
        ),
        NodeCrypto.layer,
      ),
    ),
    Layer.provideMerge(StudioStorage.layer),
  );
  // Settings outlive a restart, as the file they are kept in does.
  const settings = yield* Layer.build(ServerSettings.layerTest({ workflowsEnabled: true }));
  const database = yield* Layer.build(NodeSqliteClient.layer({ filename }));
  yield* Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 111 });
    yield* sql`INSERT INTO projection_projects (project_id,title,workspace_root,scripts_json,created_at,updated_at)
 VALUES ('one','Loopy','/one','[]','2026','2026')`;
    yield* runMigrations();
  }).pipe(Effect.provide(database));
  const run = <A, E>(
    effect: Effect.Effect<
      A,
      E,
      | StudioAutomations.StudioAutomations
      | StudioStorage.StudioStorage
      | ServerSettings.ServerSettingsService
      | SqlClient.SqlClient
    >,
  ) => effect.pipe(Effect.provide(service), Effect.provide(settings), Effect.provide(database));
  return { run, started, issues, providers, runs };
});

const save = Effect.fnUntraced(function* (revision: number, graph: StudioGraph) {
  const storage = yield* StudioStorage.StudioStorage;
  const result = yield* storage.write({
    projectId,
    id: "audit",
    name: "Daily audit",
    revision: revision - 1,
    change: { type: "save", format: 4, graph },
  });
  assert.strictEqual(result.status, "saved");
});
const automations = StudioAutomations.StudioAutomations;
const item = Effect.fnUntraced(function* (showHooks = true) {
  const { items } = yield* (yield* automations).list({ projectId }, { showHooks });
  assert.lengthOf(items, 1);
  return items[0]!;
});
const message = <A>(effect: Effect.Effect<A, { readonly message: string }, never>) =>
  effect.pipe(
    Effect.as("ok"),
    Effect.catch((error) => Effect.succeed(error.message)),
  );

it.effect("a saved schedule runs only once activated, then once per due time", () =>
  Effect.gen(function* () {
    const { run, started } = yield* world();
    yield* run(
      Effect.gen(function* () {
        yield* save(1, graphFor(hourly));
        // Saving, like importing, writes the graph and nothing else.
        assert.strictEqual((yield* item()).state, "inactive");
        yield* TestClock.adjust("3 hours");
        yield* (yield* automations).sweep;
        assert.lengthOf(started, 0);

        const activated = yield* (yield* automations).activate(
          { projectId, workflowId: "audit", revision: 1 },
          { canReadFiles: true },
        );
        assert.strictEqual(activated.state, "active");
        assert.isNotNull(activated.nextRunAt);
        // The first run is one interval away, not now.
        yield* (yield* automations).sweep;
        assert.lengthOf(started, 0);
        yield* TestClock.adjust("61 minutes");
        yield* (yield* automations).sweep;
        yield* (yield* automations).sweep;
        assert.lengthOf(started, 1);
        assert.strictEqual(started[0]!.trigger?.type, "schedule");
        assert.strictEqual((yield* item()).lastRunId, "run1");

        // A crash after the start but before the next time was kept fires the same time again.
        const sql = yield* SqlClient.SqlClient;
        const due = started[0]!.trigger!.detail.replace("Scheduled for ", "");
        yield* sql`UPDATE studio_automations SET cursor = ${due}`;
        yield* (yield* automations).sweep;
        assert.lengthOf(started, 1);
      }),
    );
    // After a restart, the time already run stays run.
    yield* run(
      Effect.gen(function* () {
        yield* (yield* automations).sweep;
        assert.lengthOf(started, 1);
        yield* TestClock.adjust("61 minutes");
        yield* (yield* automations).sweep;
        assert.lengthOf(started, 2);
      }),
    );
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("a save, archive or restore stops an active automation until activated again", () =>
  Effect.gen(function* () {
    const { run, started } = yield* world();
    yield* run(
      Effect.gen(function* () {
        const service = yield* automations;
        yield* save(1, graphFor(hourly));
        yield* service.activate(
          { projectId, workflowId: "audit", revision: 1 },
          { canReadFiles: true },
        );
        const storage = yield* StudioStorage.StudioStorage;
        for (const [revision, type] of [
          [1, "archive"],
          [2, "restore"],
        ] as const) {
          const result = yield* storage.write({
            projectId,
            id: "audit",
            name: "Daily audit",
            revision,
            change: { type },
          });
          assert.strictEqual(result.status, "saved");
        }
        assert.strictEqual((yield* item()).state, "changed");
        yield* save(4, graphFor(hourly, "Audit the code and the docs"));
        assert.strictEqual((yield* item()).state, "changed");
        yield* TestClock.adjust("2 hours");
        yield* service.sweep;
        assert.lengthOf(started, 0);
        assert.strictEqual(
          yield* message(
            service.activate(
              { projectId, workflowId: "audit", revision: 1 },
              { canReadFiles: true },
            ),
          ),
          "The workflow changed. Review it before activating.",
        );
        yield* service.activate(
          { projectId, workflowId: "audit", revision: 4 },
          { canReadFiles: true },
        );
        assert.strictEqual((yield* item()).state, "active");
        yield* service.disable({ projectId, workflowId: "audit" });
        assert.strictEqual((yield* item()).state, "inactive");
        yield* TestClock.adjust("2 hours");
        yield* service.sweep;
        assert.lengthOf(started, 0);
      }),
    );
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("a hook starts one run per delivery and refuses what it should", () =>
  Effect.gen(function* () {
    const { run, started } = yield* world();
    yield* run(
      Effect.gen(function* () {
        const service = yield* automations;
        yield* save(1, graphFor({ type: "webhook" }));
        const activated = yield* service.activate(
          { projectId, workflowId: "audit", revision: 1 },
          { canReadFiles: true },
        );
        // A client that may only read never sees the URL, which holds the secret.
        assert.isUndefined((yield* item(false)).hook);
        const [, , hookId, token] = activated.hook!.path.split("/").slice(1);
        assert.match(hookId!, /^studio-[0-9a-f]{32}$/);
        const deliver = (secret: string, delivery: string) =>
          service.deliver({
            hookId: hookId!,
            token: secret,
            request: {
              method: "POST",
              headers: { "x-github-delivery": delivery, authorization: "Bearer private" },
              query: "",
              body: '{"action":"opened"}',
            },
          });
        assert.deepStrictEqual(yield* deliver("wrong", "d1"), { _tag: "not_found" });
        const first = yield* deliver(token!, "d1");
        assert.deepStrictEqual(first, { _tag: "accepted", runId: "run1" });
        // The sender's retry keeps its delivery id: the same run, not a second one.
        assert.deepStrictEqual(yield* deliver(token!, "d1"), first);
        assert.lengthOf(started, 1);
        assert.deepStrictEqual(yield* deliver(token!, "d2"), { _tag: "accepted", runId: "run2" });
        assert.strictEqual(started[0]!.trigger?.type, "webhook");

        const sql = yield* SqlClient.SqlClient;
        const [snapshot] = yield* sql<{ snapshot_json: string }>`
          SELECT snapshot_json FROM studio_run_inputs WHERE snapshot_id = ${started[0]!.snapshotId}`;
        assert.include(snapshot!.snapshot_json, "opened");
        assert.notInclude(snapshot!.snapshot_json, "Bearer private");

        const rotated = yield* service.rotateHook({ projectId, workflowId: "audit" });
        assert.notStrictEqual(rotated.hook!.path, activated.hook!.path);
        assert.deepStrictEqual(yield* deliver(token!, "d3"), { _tag: "not_found" });

        const fresh = rotated.hook!.path.split("/").at(-1)!;
        yield* service.disable({ projectId, workflowId: "audit" });
        assert.deepStrictEqual(yield* deliver(fresh, "d4"), { _tag: "disabled" });
        yield* service.activate(
          { projectId, workflowId: "audit", revision: 1 },
          { canReadFiles: true },
        );
        // Reactivating keeps the URL a sender was given.
        assert.strictEqual((yield* item()).hook!.path, rotated.hook!.path);

        yield* (yield* ServerSettings.ServerSettingsService).updateSettings({
          workflowsEnabled: false,
        });
        assert.deepStrictEqual(yield* deliver(fresh, "d5"), { _tag: "not_found" });
        assert.strictEqual(
          yield* message(
            service.activate(
              { projectId, workflowId: "audit", revision: 1 },
              { canReadFiles: true },
            ),
          ),
          Workflows.OFF,
        );
        assert.lengthOf(started, 2);
      }),
    );
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("new issues start one run each; issues from before activation start none", () =>
  Effect.gen(function* () {
    const { run, started, issues } = yield* world();
    const startedIssues = () => started.map((ref) => ref.trigger?.detail);
    yield* run(
      Effect.gen(function* () {
        const service = yield* automations;
        yield* TestClock.setTime(Date.parse("2026-12-18T09:00:00Z"));
        issues.push(issueAt("1", "2026-12-18T08:00:00Z"));
        yield* save(1, graphFor({ type: "issues", labels: ["bug"] }));
        yield* service.activate(
          { projectId, workflowId: "audit", revision: 1 },
          { canReadFiles: true },
        );
        yield* service.sweep;
        assert.lengthOf(started, 0);
        issues.push(issueAt("3", "2026-12-18T09:05:00Z"));
        yield* TestClock.adjust("6 minutes");
        yield* service.sweep;
        assert.deepStrictEqual(startedIssues(), ["#3 · Issue 3"]);
        // GitHub can list an issue only after newer ones.
        issues.push(issueAt("2", "2026-12-18T09:03:00Z"));
        yield* TestClock.adjust("2 minutes");
        yield* service.sweep;
        assert.deepStrictEqual(startedIssues(), ["#3 · Issue 3", "#2 · Issue 2"]);
        yield* TestClock.adjust("2 minutes");
        yield* service.sweep;
        assert.lengthOf(started, 2);
      }),
    );
    // After a restart, the issues already run stay run.
    yield* run(
      Effect.gen(function* () {
        yield* (yield* automations).sweep;
        assert.deepStrictEqual(startedIssues(), ["#3 · Issue 3", "#2 · Issue 2"]);
      }),
    );
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "GitHub stops after three failed starts across restarts and requires fresh activation",
  () =>
    Effect.gen(function* () {
      const { run, started, issues, providers } = yield* world();
      const target = { projectId, workflowId: "audit", revision: 1 };
      const permissions = { canReadFiles: true };
      yield* run(
        Effect.gen(function* () {
          yield* TestClock.setTime(Date.parse("2026-12-18T09:00:00Z"));
          yield* save(1, graphFor({ type: "issues" }));
          yield* (yield* automations).activate(target, permissions);
        }),
      );
      issues.push(issueAt("1", "2026-12-18T09:00:01Z"), issueAt("2", "2026-12-18T09:00:02Z"));
      providers.pop();
      for (const state of ["active", "active", "inactive"]) {
        yield* TestClock.adjust("1 minute");
        yield* run(
          Effect.gen(function* () {
            yield* (yield* automations).sweep;
            const current = yield* item();
            assert.strictEqual(current.state, state);
            assert.isNotNull(current.lastError);
          }),
        );
      }
      providers.push(codex);
      yield* run(
        Effect.gen(function* () {
          const service = yield* automations;
          yield* service.sweep;
          assert.lengthOf(started, 0);
          yield* service.activate(target, permissions);
          issues.push(issueAt("3", "2026-12-18T09:03:01Z"));
          yield* TestClock.adjust("1 minute");
          yield* service.sweep;
          assert.deepStrictEqual(
            started.map((ref) => ref.trigger?.detail),
            ["#3 · Issue 3"],
          );
          assert.isNull((yield* item()).lastError);
        }),
      );
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("GitHub recovery drains five new starts per poll without counting previous runs", () =>
  Effect.gen(function* () {
    const { run, started, issues, providers, runs } = yield* world();
    yield* run(
      Effect.gen(function* () {
        const service = yield* automations;
        yield* TestClock.setTime(Date.parse("2026-12-18T09:00:00Z"));
        yield* save(1, graphFor({ type: "issues" }));
        yield* service.activate(
          { projectId, workflowId: "audit", revision: 1 },
          { canReadFiles: true },
        );
        for (let key = 1; key <= 7; key++)
          issues.push(issueAt(String(key), "2026-12-18T09:00:01Z"));
        providers.pop();
        yield* TestClock.adjust("1 minute");
        yield* service.sweep;
        assert.isNotNull((yield* item()).lastError);
        providers.push(codex);
        yield* TestClock.adjust("1 minute");
        yield* service.sweep;
        assert.lengthOf(started, 5);
        assert.isNull((yield* item()).lastError);
        // Materialize the rows normally written by the workflow engine.
        const sql = yield* SqlClient.SqlClient;
        for (const [key, id] of runs) {
          yield* sql`INSERT INTO workflow_runs (run_id,workflow,version,engine_tag,idempotency_key,title,status,input_json,started_at,updated_at)
          VALUES (${id},${studioWorkflowName},1,${id},${key},'Audit','running','{}','2026','2026')`;
        }
        yield* TestClock.adjust("1 minute");
        yield* service.sweep;
        assert.lengthOf(started, 7);
      }),
    );
  }).pipe(Effect.provide(NodeServices.layer)),
);
