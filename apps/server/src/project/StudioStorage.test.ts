import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import {
  ProjectId,
  ProviderInstanceId,
  studioNodeKinds,
  type StudioGraph,
  type StudioWriteInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { runMigrations } from "../persistence/Migrations.ts";
import * as StudioStorage from "./StudioStorage.ts";

const projectId = ProjectId.make("one");
const other = ProjectId.make("two");
const key = { projectId, id: "one" };
const graph: StudioGraph = {
  nodes: studioNodeKinds.map((kind, i) => ({
    kind,
    id: kind,
    name: kind,
    text: "Draft",
    ...(kind === "skill" ? { sourcePath: ".agents/skills/review/SKILL.md" } : {}),
    detail: "Details",
    first: "Ready",
    second: "Revise",
    position: { x: -13.5, y: i * 40 },
  })),
  links: [
    { from: "approval", port: "first", to: "process" },
    { from: "approval", port: "second", to: "agent" },
    { from: "agent", port: "next", to: "approval" },
    { from: "skill", port: "guidance", to: "agent" },
    { from: "skill", port: "guidance", to: "process" },
  ],
};
const first: StudioWriteInput = {
  ...key,
  name: "Review",
  revision: 0,
  change: { type: "save", format: 1, graph },
};
it.effect(
  "reopens saved graphs, isolates projects, and serializes saves, restores and retries",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const filename = yield* fs.makeTempFileScoped();
      const database = () =>
        StudioStorage.layer.pipe(Layer.provideMerge(NodeSqliteClient.layer({ filename })));
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* runMigrations({ toMigrationInclusive: 111 });
        yield* sql`INSERT INTO projection_projects (project_id,title,workspace_root,scripts_json,created_at,updated_at)
 VALUES ('one','Loopy','/one','[]','2026','2026'),('two','Loopy','/two','[]','2026','2026')`;
        yield* runMigrations();
        const store = yield* StudioStorage.StudioStorage;
        const large = {
          ...graph,
          nodes: graph.nodes.map((node) => ({ ...node, text: "字".repeat(90000) })),
        };
        assert.strictEqual(
          (yield* store.write({ ...first, change: { type: "save", format: 1, graph: large } }))
            .status,
          "invalid",
        );
        assert.strictEqual((yield* store.write({ ...first, name: "    " })).status, "invalid");
        const saved = yield* store.write(first);
        assert.strictEqual(saved.status, "saved");
        assert.deepStrictEqual(yield* store.write(first), saved);
        assert.strictEqual(yield* store.get({ ...key, projectId: other }), null);
        assert.strictEqual((yield* store.write({ ...first, id: "copy" })).status, "nameTaken");
        assert.strictEqual((yield* store.write({ ...first, projectId: other })).status, "saved");
      }).pipe(Effect.provide(database()));
      yield* Effect.gen(function* () {
        const store = yield* StudioStorage.StudioStorage;
        const reopened = yield* store.get(key);
        assert.deepStrictEqual(reopened?.graph, graph);
        assert.strictEqual(reopened?.revision, 1);
        const results = yield* Effect.forEach(
          ["A", "B"],
          (name) => store.write({ ...first, name, revision: 1 }),
          { concurrency: "unbounded" },
        );
        assert.deepStrictEqual(results.map((r) => r.status).sort(), ["conflict", "saved"]);
        const list = yield* store.list({ projectId });
        assert.lengthOf(list, 1);
        assert.isFalse("graph" in list[0]!);
        const name = list[0]!.name;
        const archive = { ...key, name, revision: 2, change: { type: "archive" } } as const;
        assert.strictEqual((yield* store.write(archive)).status, "saved");
        assert.strictEqual((yield* store.write({ ...first, revision: 2 })).status, "conflict");
        assert.strictEqual((yield* store.write({ ...first, id: "new", name })).status, "saved");
        const restore = { ...key, name, revision: 3, change: { type: "restore" } } as const;
        assert.strictEqual((yield* store.write(restore)).status, "nameTaken");
        assert.strictEqual((yield* store.write({ ...restore, name: "Restored" })).status, "saved");
        assert.strictEqual((yield* store.get(key))?.revision, 4);
        const sql = yield* SqlClient.SqlClient;
        const nested: StudioGraph = {
          ...graph,
          nodes: graph.nodes.map((node) =>
            node.kind === "process"
              ? { ...node, settings: { kind: "process", workflowId: "new" } }
              : node,
          ),
        };
        const upgraded = {
          ...first,
          name: "Restored",
          revision: 4,
          change: { type: "save", format: 2, graph: nested },
        } as const;
        assert.strictEqual((yield* store.write(upgraded)).status, "saved");
        assert.deepStrictEqual((yield* store.get(key))?.graph, nested);
        assert.strictEqual((yield* store.write({ ...first, revision: 5 })).status, "invalid");
        assert.strictEqual(
          (yield* store.write({ ...upgraded, revision: 5, change: { ...upgraded.change, graph } }))
            .status,
          "saved",
        );
        assert.strictEqual((yield* store.get(key))?.format, 1);
        const model = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" };
        const chosen: StudioGraph = {
          ...graph,
          nodes: graph.nodes.map((node) =>
            node.kind === "agent"
              ? { ...node, settings: { kind: "agent", fresh: true, model } }
              : node,
          ),
        };
        const withModel = {
          ...upgraded,
          revision: 6,
          change: { type: "save", format: 3, graph: chosen },
        } as const;
        assert.strictEqual(
          (yield* store.write({ ...withModel, change: { ...withModel.change, format: 2 } })).status,
          "invalid",
        );
        assert.strictEqual((yield* store.write(withModel)).status, "saved");
        const saved = yield* store.get(key);
        assert.strictEqual(saved?.format, 3);
        assert.deepStrictEqual(saved?.graph, chosen);
        assert.strictEqual((yield* store.write({ ...upgraded, revision: 7 })).status, "invalid");
        assert.strictEqual(
          (yield* store.write({
            ...withModel,
            revision: 7,
            change: { ...withModel.change, graph: nested },
          })).status,
          "saved",
        );
        assert.strictEqual((yield* store.get(key))?.format, 2);
        yield* sql`UPDATE studio_workflows SET format=4 WHERE project_id='one' AND id='one'`;
        assert.strictEqual((yield* store.write({ ...first, revision: 4 })).status, "invalid");
        assert.strictEqual((yield* store.get(key).pipe(Effect.flip))._tag, "StudioStorageError");
        yield* sql`UPDATE projection_projects SET deleted_at='now' WHERE project_id='one'`;
        assert.strictEqual(yield* store.get(key), null);
        assert.strictEqual((yield* store.write({ ...first, id: "z" })).status, "unavailable");
        assert.strictEqual((yield* store.get({ ...key, projectId: other }))?.revision, 1);
      }).pipe(Effect.provide(database()));
    }).pipe(Effect.provide(NodeServices.layer)),
);
