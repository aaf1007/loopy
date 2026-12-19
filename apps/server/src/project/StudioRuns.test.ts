import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type StudioGraph,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { runMigrations } from "../persistence/Migrations.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Workflows from "../workflows/Workflows.ts";
import * as WorkspaceFileSystem from "../workspace/WorkspaceFileSystem.ts";
import * as ProjectService from "./ProjectService.ts";
import { readStudioSnapshot } from "./StudioSnapshot.ts";
import * as StudioRuns from "./StudioRuns.ts";
import * as StudioStorage from "./StudioStorage.ts";

const projectId = ProjectId.make("one");
const provider = (instanceId: string, driver: string): ServerProvider => ({
  instanceId: ProviderInstanceId.make(instanceId),
  driver: ProviderDriverKind.make(driver),
  enabled: true,
  installed: true,
  status: "ready",
  auth: { status: "authenticated" },
  version: null,
  checkedAt: "2026-12-01T00:00:00Z",
  models: [],
  slashCommands: [],
  skills: [],
});
const review = (instanceId: string, model: string): StudioGraph => ({
  nodes: [
    {
      id: "review",
      kind: "agent",
      name: "Review",
      text: "Review the change",
      detail: "",
      first: "",
      second: "",
      position: { x: 0, y: 0 },
      settings: {
        kind: "agent",
        fresh: false,
        model: { instanceId: ProviderInstanceId.make(instanceId), model },
      },
    },
  ],
  links: [],
});

it.effect("starts a run only when every chosen step model can run in the project", () =>
  Effect.gen(function* () {
    const filename = yield* (yield* FileSystem.FileSystem).makeTempFileScoped();
    const started: unknown[] = [];
    const layer = StudioRuns.layer.pipe(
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
          Layer.mock(ProviderRegistry.ProviderRegistry)({
            getProviders: Effect.succeed([
              provider("codex", "codex"),
              provider("claudeAgent", "claudeAgent"),
            ]),
          }),
          ServerSettings.layerTest({
            workflowsEnabled: true,
            providerInstances: {
              [ProviderInstanceId.make("codex_work")]: { driver: ProviderDriverKind.make("codex") },
            },
            projectSettingsOverrides: {
              [projectId]: {
                providerInstances: { [ProviderInstanceId.make("claudeAgent")]: { enabled: false } },
              },
            },
          }),
          Layer.mock(ThreadManagement.ThreadManagementService)({}),
          Layer.mock(WorkspaceFileSystem.WorkspaceFileSystem)({}),
          Layer.mock(Workflows.Workflows)({
            start: (_workflow, input) =>
              Effect.sync(() => ({ runId: "run" + started.push(input) })),
          }),
        ),
      ),
      Layer.provideMerge(NodeSqliteClient.layer({ filename })),
    );
    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 111 });
      yield* sql`INSERT INTO projection_projects (project_id,title,workspace_root,scripts_json,created_at,updated_at)
 VALUES ('one','Loopy','/one','[]','2026','2026')`;
      yield* runMigrations();
      const storage = yield* StudioStorage.StudioStorage;
      const runs = yield* StudioRuns.StudioRuns;
      const attempt = Effect.fnUntraced(function* (revision: number, graph: StudioGraph) {
        const change = { type: "save", format: 3, graph } as const;
        const write = { projectId, id: "root", name: "Root", revision: revision - 1, change };
        assert.strictEqual((yield* storage.write(write)).status, "saved");
        const requestId = "manual_" + revision;
        const input = { projectId, id: "root", revision, request: "Go", requestId };
        return yield* runs.start(input, { canReadFiles: true }).pipe(
          Effect.as(requestId),
          Effect.catch((error) => Effect.succeed(error.message)),
        );
      });

      const snapshot = yield* attempt(1, review("codex", "gpt-5.5"));
      assert.lengthOf(started, 1);
      // Every agent step names its model, so the run itself needs none.
      assert.isUndefined((yield* readStudioSnapshot(sql, snapshot)).launch.model);
      assert.strictEqual(
        yield* attempt(2, review("claudeAgent", "sonnet")),
        "Root · Review · sonnet is unavailable. Enable its provider or choose another model.",
      );
      assert.strictEqual(
        yield* attempt(3, review("codex_work", "gpt-5.4")),
        "Root · Review · gpt-5.4 is unavailable. Enable its provider or choose another model.",
      );
      assert.lengthOf(started, 1);
      // Unattended keys are the server's own: no client can claim a future delivery's run.
      const claimed = { projectId, id: "root", revision: 3, request: "Go", requestId: "auto_x" };
      assert.strictEqual(
        yield* runs.start(claimed, { canReadFiles: true }).pipe(
          Effect.as("started"),
          Effect.catch((error) => Effect.succeed(error.message)),
        ),
        "Invalid workflow request identifier.",
      );
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(NodeServices.layer)),
);
