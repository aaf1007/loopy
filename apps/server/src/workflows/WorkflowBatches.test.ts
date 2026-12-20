import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type AuthMcpClientAccess,
  type Project,
  type StudioGraph,
  type StudioStep,
  type WorkflowBatchStartInput,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { WorkflowBatchTargets } from "./WorkflowBatchTargets.ts";
import { runMigrations } from "../persistence/Migrations.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as StudioStorage from "../project/StudioStorage.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as WorkspaceFileSystem from "../workspace/WorkspaceFileSystem.ts";
import { makeStudioWorkflow } from "./StudioWorkflow.ts";
import { WorkflowAgents } from "./WorkflowAgents.ts";
import { recoverWorkflowBatches } from "./WorkflowBatchDispatch.ts";
import * as WorkflowBatches from "./WorkflowBatches.ts";
import * as WorkflowEngine from "./WorkflowEngine.ts";
import { WorkflowForge, unavailable as noForge } from "./WorkflowForge.ts";
import { Workflows, WorkflowInputError } from "./Workflows.ts";

const here = EnvironmentId.make("here");
const there = EnvironmentId.make("there");
const source = {
  environmentId: here,
  projectId: ProjectId.make("source"),
  id: "review",
  revision: 1,
};
const permissions = { canReadFiles: false };
const model = { instanceId: ProviderInstanceId.make("codex"), model: "fixture" };
const step = (kind: StudioStep["kind"], id: string): StudioStep => ({
  kind,
  id,
  name: id,
  text: id,
  first: "",
  second: "",
  detail: "",
  position: { x: 0, y: 0 },
});
const graph: StudioGraph = {
  nodes: [
    step("agent", "prepare"),
    step("approval", "review"),
    step("stop", "finish"),
    {
      ...step("validation", "check"),
      settings: {
        kind: "validation",
        rule: { field: "decision", operator: "equals", value: "Approve" },
      },
    },
  ],
  links: [
    { from: "prepare", to: "review", port: "next" },
    { from: "review", to: "finish", port: "first" },
    { from: "review", to: "check", port: "second" },
  ],
};

const fixture = Effect.fnUntraced(function* () {
  const fs = yield* FileSystem.FileSystem;
  const workspaceRoot = yield* fs.makeTempDirectoryScoped();
  const sourceRoot = yield* fs.makeTempDirectoryScoped();
  const database = NodeSqliteClient.layer({ filename: yield* fs.makeTempFileScoped() });
  const sql = Context.get(yield* Layer.build(database), SqlClient.SqlClient);
  const projectId = ProjectId.make("app");
  const local = { environmentId: here, projectId, workspaceRoot };
  const remote = { environmentId: there, projectId, workspaceRoot: "/linked/app" };
  const project = (id: ProjectId): Project => ({
    id,
    title: id,
    workspaceRoot: id === source.projectId ? sourceRoot : workspaceRoot,
    defaultModelSelection: model,
    scripts: [],
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    deletedAt: null,
  });
  const state = {
    access: "approval-required" as AuthMcpClientAccess,
    enabled: true,
    crash: false,
    archived: false,
    peerLabs: true,
    paused: false,
    guidance: "Fixture instructions",
  };
  const calls: Array<Parameters<WorkflowAgents["Service"]["start"]>[0]> = [];
  const agents = WorkflowAgents.of({
    start: (input) =>
      Effect.sync(() => ({
        threadId: "fixture",
        turnId: String(calls.push(input)),
        ...(input.environment === there ? { environment: there } : {}),
      })),
    result: () =>
      state.paused
        ? Effect.succeed({ ending: "stopped", detail: "Agent failed", reply: "" })
        : Effect.succeed({ ending: "completed", detail: "", reply: "ready" }),
    interrupt: () => Effect.succeed("stopped"),
  });
  yield* runMigrations().pipe(Effect.provide(database));
  yield* sql`INSERT INTO projection_projects(project_id,title,workspace_root,scripts_json,created_at,updated_at)
    VALUES('source','Source',${sourceRoot},'[]','2026','2026')`;
  const storage = Context.get(
    yield* Layer.build(StudioStorage.layer.pipe(Layer.provide(database))),
    StudioStorage.StudioStorage,
  );
  const save = (revision: number, data: StudioGraph) =>
    storage.write({
      projectId: source.projectId,
      id: source.id,
      name: "Review",
      revision,
      change: { type: "save", format: 2, graph: data },
    });
  assert.equal((yield* save(0, graph)).status, "saved");
  const dependencies = Layer.mergeAll(
    Layer.mock(ServerEnvironment.ServerEnvironment)({
      getEnvironmentId: Effect.succeed(here),
      getDescriptor: Effect.succeed({
        environmentId: here,
        label: "Laptop",
        platform: { os: "linux", arch: "x64" },
        serverVersion: "0.0.0",
        capabilities: { repositoryIdentity: false },
      }),
    }),
    Layer.mock(ProjectService.ProjectService)({
      getById: (id) =>
        id === ProjectId.make("missing")
          ? Effect.succeedNone
          : Effect.succeedSome({
              ...project(id),
              archivedAt: state.archived && id === projectId ? "2026" : null,
            }),
    }),
    Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
      namedProjectsRoot: workspaceRoot,
      isScratchProject: (id) => Effect.succeed(id === "scratch"),
    }),
    Layer.mock(PeerLinks.PeerLinks)({
      enabled: Effect.sync(() => state.enabled),
      resolve: (environmentId) =>
        Effect.succeed({
          link: {
            environmentId,
            label: "VPS",
            access: state.access,
            linkedAt: DateTime.makeUnsafe(0),
            expiresAt: DateTime.makeUnsafe("2099-01-01"),
            lastReachedAt: null,
            lastError: null,
            urls: [],
          },
          capabilities: { repositoryIdentity: false, workflowBatches: true },
          url: "https://fixture.invalid",
          token: "fixture",
        }),
    }),
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request) =>
        Effect.sync(() => {
          assert.equal(request.url, "https://fixture.invalid/api/peer-link/workflow-target");
          assert.equal(request.headers.authorization, "Bearer fixture");
          const payload =
            request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "";
          assert.deepStrictEqual(JSON.parse(payload), remote);
          return HttpClientResponse.fromWeb(
            request,
            state.peerLabs
              ? Response.json({ ...project(projectId), workspaceRoot: remote.workspaceRoot })
              : Response.json({ message: "Disabled" }, { status: 403 }),
          );
        }),
      ),
    ),
    Layer.mock(ProviderRegistry.ProviderRegistry)({
      getProviders: Effect.succeed([
        {
          instanceId: model.instanceId,
          driver: ProviderDriverKind.make("codex"),
          enabled: true,
          installed: true,
          status: "ready",
          auth: { status: "authenticated" },
          version: null,
          checkedAt: "2026-01-01T00:00:00Z",
          models: [],
          slashCommands: [],
          skills: [],
        },
      ]),
    }),
    ServerSettings.layerTest({
      workflowsEnabled: true,
      linkedEnvironmentsEnabled: true,
      defaultModelSelection: model,
    }),
    Layer.mock(ThreadManagement.ThreadManagementService)({}),
    Layer.mock(WorkspaceFileSystem.WorkspaceFileSystem)({
      readFile: ({ cwd, relativePath }) =>
        Effect.sync(() => {
          assert.equal(cwd, local.workspaceRoot);
          return {
            relativePath,
            contents: state.guidance,
            byteLength: state.guidance.length,
            truncated: false,
          };
        }),
    }),
  );
  const engine = WorkflowEngine.layer([makeStudioWorkflow(sql)]).pipe(
    Layer.provide(Layer.succeed(WorkflowAgents, agents)),
    Layer.provide(Layer.succeed(WorkflowForge, noForge)),
    Layer.provide(database),
    Layer.provide(NodeCrypto.layer),
  );
  const boot = <A, E>(
    effect: Effect.Effect<
      A,
      E,
      | WorkflowBatches.WorkflowBatches
      | WorkflowBatchTargets
      | Workflows
      | ServerSettings.ServerSettingsService
    >,
  ) =>
    Effect.raceFirst(
      Effect.scoped(
        effect.pipe(
          Effect.provide(
            WorkflowBatches.layer.pipe(
              Layer.provideMerge(dependencies),
              Layer.provideMerge(
                Layer.effect(
                  Workflows,
                  Effect.gen(function* () {
                    const real = yield* Workflows;
                    return Workflows.of({
                      ...real,
                      start: (...args) => {
                        if (state.crash && args[2].idempotencyKey.endsWith("_1_0"))
                          return Effect.fail(
                            new WorkflowInputError({ problem: "Fixture interruption" }),
                          );
                        return real.start(...args);
                      },
                    });
                  }),
                ).pipe(Layer.provide(engine)),
              ),
              Layer.provide(database),
              Layer.provide(NodeCrypto.layer),
            ),
          ),
        ),
      ),
      Effect.forever(TestClock.adjust("1 second")),
    );
  const checked = Effect.gen(function* () {
    const service = yield* WorkflowBatches.WorkflowBatches;
    const results = yield* service.preview(
      {
        ...source,
        targets: [
          local,
          remote,
          local,
          { ...local, projectId: ProjectId.make("scratch") },
          { ...local, projectId: ProjectId.make("missing") },
        ],
      },
      permissions,
    );
    assert.deepStrictEqual(
      results.map((result) => result.eligible),
      [true, true, false, false],
    );
    const targets = results.filter((result) => result.eligible);
    return {
      ...source,
      profileName: "Team",
      batchId: "fixture",
      request: "Review",
      targets,
    } satisfies WorkflowBatchStartInput;
  });
  return { calls, sql, state, boot, checked, save, local, remote };
});

it.effect(
  "a paused batch step cannot bypass a revoked link through the ordinary resume action",
  () =>
    Effect.gen(function* () {
      const { boot, checked, state } = yield* fixture();
      yield* boot(
        Effect.gen(function* () {
          const service = yield* WorkflowBatches.WorkflowBatches;
          const engine = yield* Workflows;
          const input = yield* checked;
          state.paused = true;
          const [id] = yield* service.start(
            { ...input, targets: input.targets.slice(1) },
            permissions,
          );
          yield* engine.waitFor(id!, (run) => run.status === "paused");
          state.paused = false;
          state.access = "read-only";
          yield* engine.resume(id!).pipe(Effect.flip);
          yield* service.resume(id!, permissions).pipe(Effect.flip);
          yield* service.retry(id!, permissions).pipe(Effect.flip);
          assert.equal((yield* engine.get(id!)).run.status, "paused");
          state.access = "approval-required";
          yield* service.resume(id!, permissions);
          yield* engine.waitFor(id!, (run) => run.status === "waiting");
          yield* engine.cancel(id!);
          assert.lengthOf(yield* engine.list(), 1);
        }),
      );
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "uses the destination folder for guidance and refuses changed content or lost read access",
  () =>
    Effect.gen(function* () {
      const { boot, local, remote, save, state, sql } = yield* fixture();
      assert.equal(
        (yield* save(1, {
          nodes: [...graph.nodes, { ...step("instructions", "guide"), sourcePath: "AGENTS.md" }],
          links: [...graph.links, { from: "guide", to: "prepare", port: "guidance" }],
        })).status,
        "saved",
      );
      yield* boot(
        Effect.gen(function* () {
          const service = yield* WorkflowBatches.WorkflowBatches;
          const allowed = { canReadFiles: true };
          const preview = yield* service.preview(
            { ...source, revision: 2, targets: [local, remote] },
            allowed,
          );
          assert.deepStrictEqual(
            preview.map((item) => item.eligible),
            [true, false],
          );
          const batch = {
            ...source,
            revision: 2,
            profileName: "Work",
            batchId: "guide",
            request: "Review",
            targets: preview.filter((item) => item.eligible),
          };
          assert.include(
            (yield* service.start(batch, permissions).pipe(Effect.flip)).message,
            "file access",
          );
          state.guidance = "Different instructions";
          assert.include(
            (yield* service.start(batch, allowed).pipe(Effect.flip)).message,
            "changed",
          );
          assert.isEmpty(yield* sql`SELECT * FROM studio_run_inputs`);
        }),
      );
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "the receiving server checks its own link, Labs, model and workspace before accepting a target",
  () =>
    Effect.gen(function* () {
      const { local, boot } = yield* fixture();
      yield* boot(
        Effect.gen(function* () {
          const targets = yield* WorkflowBatchTargets;
          const settings = yield* ServerSettings.ServerSettingsService;
          const caller = { peerLink: true, access: "approval-required" } as const;
          assert.deepStrictEqual(
            (yield* targets.checkLink(caller, local)).defaultModelSelection,
            model,
          );
          yield* targets.checkLink({ ...caller, peerLink: false }, local).pipe(Effect.flip);
          yield* targets.checkLink({ ...caller, access: "read-only" }, local).pipe(Effect.flip);
          yield* targets.checkLink(caller, { ...local, workspaceRoot: "/moved" }).pipe(Effect.flip);
          yield* targets.checkLink(caller, { ...local, environmentId: there }).pipe(Effect.flip);
          yield* settings.updateSettings({ linkedEnvironmentsEnabled: false });
          yield* targets.checkLink(caller, local).pipe(Effect.flip);
          yield* settings.updateSettings({
            linkedEnvironmentsEnabled: true,
            workflowsEnabled: false,
          });
          yield* targets.checkLink(caller, local).pipe(Effect.flip);
        }),
      );
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "checks all targets again before accepting any work, including links, revisions and Labs",
  () =>
    Effect.gen(function* () {
      const { calls, sql, state, boot, checked, save } = yield* fixture();
      yield* boot(
        Effect.gen(function* () {
          const service = yield* WorkflowBatches.WorkflowBatches;
          const settings = yield* ServerSettings.ServerSettingsService;
          const input = yield* checked;
          assert.isEmpty(yield* sql`SELECT * FROM studio_run_inputs`);
          const refuse = (candidate: WorkflowBatchStartInput = input) =>
            service.start(candidate, permissions).pipe(Effect.flip);
          yield* refuse({ ...input, targets: [] });
          state.access = "read-only";
          assert.include((yield* refuse()).message, "permission");
          state.access = "approval-required";
          state.enabled = false;
          assert.include((yield* refuse()).message, "off");
          state.enabled = true;
          state.peerLabs = false;
          yield* refuse();
          state.peerLabs = true;
          state.archived = true;
          yield* refuse();
          state.archived = false;
          yield* settings.updateSettings({ workflowsEnabled: false });
          yield* refuse();
          yield* settings.updateSettings({ workflowsEnabled: true });
          assert.equal(
            (yield* save(1, {
              ...graph,
              nodes: graph.nodes.map((node) => ({ ...node, text: "changed" })),
            })).status,
            "saved",
          );
          assert.include((yield* refuse()).message, "changed");
          assert.isEmpty(yield* sql`SELECT * FROM studio_run_inputs`);
          assert.isEmpty(yield* sql`SELECT * FROM workflow_runs`);
          assert.isEmpty(calls);
        }),
      );
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect(
  "recovers the second target after an interrupted dispatch and retries only the failed project",
  () =>
    Effect.gen(function* () {
      const { calls, sql, state, boot, checked, local } = yield* fixture();
      state.crash = true;
      const input = yield* boot(
        Effect.gen(function* () {
          const service = yield* WorkflowBatches.WorkflowBatches;
          const engine = yield* Workflows;
          const batch = yield* checked;
          assert.include(
            (yield* service
              .start({ ...batch, targets: [...batch.targets, batch.targets[0]!] }, permissions)
              .pipe(Effect.flip)).message,
            "interruption",
          );
          const [run] = yield* engine.list();
          yield* engine.waitFor(run!.runId, (item) => item.status === "waiting");
          assert.lengthOf(calls, 1);
          assert.lengthOf(yield* sql`SELECT * FROM studio_run_inputs`, 2);
          return batch;
        }),
      );
      state.crash = false;
      yield* boot(
        Effect.gen(function* () {
          const service = yield* WorkflowBatches.WorkflowBatches;
          const engine = yield* Workflows;
          yield* recoverWorkflowBatches(sql, engine, there);
          assert.lengthOf(yield* engine.list(), 1);
          yield* recoverWorkflowBatches(sql, engine, here);
          assert.lengthOf(yield* engine.list(), 2);
          const [ok, failed] = yield* service.start(input, permissions);
          const ready = (id: string) => engine.waitFor(id, (item) => item.status === "waiting");
          const first = yield* ready(ok!);
          const second = yield* ready(failed!);
          assert.equal(first.studio?.projectId, source.projectId);
          assert.equal(first.studio?.batch?.target.environmentId, here);
          assert.equal(second.studio?.batch?.target.environmentId, there);
          assert.deepStrictEqual(
            calls.map((call) => [call.environment, call.project]),
            [
              [here, "app"],
              [there, "app"],
            ],
          );
          const extra = yield* service.preview(
            { ...source, targets: [{ ...local, projectId: ProjectId.make("new") }] },
            permissions,
          );
          yield* service
            .start(
              { ...input, targets: [...input.targets, ...extra.filter((item) => item.eligible)] },
              permissions,
            )
            .pipe(Effect.flip);
          yield* engine.answer(ok!, first.detail!, { choice: "Approve" });
          yield* engine.answer(failed!, second.detail!, { choice: "Revise" });
          yield* engine.waitFor(ok!, (run) => run.status === "completed");
          yield* engine.waitFor(failed!, (run) => run.status === "stopped");
          yield* service.retry(ok!, permissions).pipe(Effect.flip);
          const retry = yield* service.retry(failed!, permissions);
          yield* ready(retry);
          assert.equal(yield* service.retry(failed!, permissions), retry);
          yield* engine.cancel(retry);
          yield* service.retry(retry, permissions).pipe(Effect.flip);
          assert.equal((yield* engine.get(retry)).run.status, "cancelled");
          assert.deepStrictEqual(yield* service.start(input, permissions), [ok!, failed!]);
          assert.lengthOf(yield* engine.list(), 3);
          assert.deepStrictEqual(
            calls.map((call) => call.environment),
            [here, there, there],
          );
        }),
      );
    }).pipe(Effect.provide(NodeServices.layer)),
);
