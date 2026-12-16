import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { ProjectId, ThreadId, type StudioStep, type StudioGraph } from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { runMigrations } from "../persistence/Migrations.ts";
import * as StudioLibrary from "./StudioLibrary.ts";
import * as StudioStorage from "./StudioStorage.ts";

const projectId = ProjectId.make("one");
const other = ProjectId.make("two");
const threadId = ThreadId.make("thread");
const target = { projectId, threadId };
function node(kind: StudioStep["kind"], patch: Partial<StudioStep> = {}): StudioStep {
  return {
    kind,
    id: kind,
    name: kind,
    text: "Test",
    detail: "",
    first: "",
    second: "",
    position: { x: 0, y: 0 },
    ...patch,
  };
}
const agents: StudioGraph = { nodes: [node("agent")], links: [] };
const nested: StudioGraph = {
  nodes: [
    node("process", { settings: { kind: "process", workflowId: "agent" } }),
    node("instructions", { text: "private draft", sourcePath: "AGENTS.md" }),
  ],
  links: [{ from: "instructions", to: "process", port: "guidance" }],
};
const runtime = Layer.unwrap(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const filename = yield* fs.makeTempFileScoped();
    return StudioLibrary.layer.pipe(Layer.provideMerge(NodeSqliteClient.layer({ filename })));
  }),
).pipe(Layer.provide(NodeServices.layer));
const seed = Effect.gen(function* () {
  yield* runMigrations();
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO projection_projects(project_id,title,workspace_root,scripts_json,created_at,updated_at)
    VALUES ('one','A','/one','[]','2026','2026'),('two','B','/two','[]','2026','2026')`;
  const storage = yield* StudioStorage.StudioStorage;
  const library = yield* StudioLibrary.StudioLibrary;
  for (const [id, graph] of [
    ["agent", agents],
    ["process", nested],
  ] as const)
    assert.equal(
      (yield* storage.write({
        projectId,
        id,
        name: id,
        revision: 0,
        change: { type: "save", format: 2, graph },
      })).status,
      "saved",
    );
  return { library, storage, sql };
});
it.effect("distinguishes opt-out from inheritance and keeps archived choices visible", () =>
  Effect.gen(function* () {
    const { library, storage } = yield* seed;
    const use = (id: string) => ({ type: "workflow", id }) as const;
    yield* library.choose({ projectId, choice: use("agent") });
    assert.equal((yield* library.preferences(target)).effective?.id, "agent");
    yield* library.choose({ ...target, choice: use("process") });
    assert.equal((yield* library.preferences(target)).effective?.id, "process");
    assert.equal((yield* library.preferences({ projectId })).effective?.id, "agent");
    yield* library.choose({ ...target, choice: { type: "none" } });
    yield* library.choose({ projectId, choice: use("process") });
    assert.isNull((yield* library.preferences(target)).effective);
    yield* library.choose({ ...target, choice: { type: "default" } });
    assert.equal((yield* library.preferences(target)).effective?.id, "process");
    yield* storage.write({
      projectId,
      id: "process",
      name: "process",
      revision: 1,
      change: { type: "archive" },
    });
    assert.equal((yield* library.preferences(target)).effective?.archived, true);
    assert.isNull((yield* library.preferences({ projectId: other, threadId })).projectDefault);
    yield* library.choose({ projectId, choice: { type: "none" } });
    assert.isNull((yield* library.preferences(target)).effective);
    assert.equal(
      (yield* library.choose({ projectId: other, choice: use("agent") }).pipe(Effect.flip))._tag,
      "StudioRunError",
    );
  }).pipe(Effect.provide(runtime)),
);
it.effect(
  "shares a portable graph without hidden drafts, remaps every process and rolls back name conflicts",
  () =>
    Effect.gen(function* () {
      const { library, storage } = yield* seed;
      const bundle = yield* library.exportBundle({ projectId, id: "process" });
      assert.lengthOf(bundle.workflows, 2);
      assert.equal(bundle.workflows[0]!.graph.nodes[1]?.text, "");
      const copy = { projectId: other, requestId: "new", name: "Release", bundle };
      const imported = yield* library.importBundle(copy);
      assert.deepStrictEqual(yield* library.importBundle(copy), imported);
      const doc = yield* storage.get({ projectId: other, id: imported.id });
      assert.deepStrictEqual(doc?.graph.nodes[0]?.settings, {
        kind: "process",
        workflowId: "new_1",
      });
      assert.deepStrictEqual(
        (yield* storage.get({ projectId: other, id: "new_1" }))?.graph,
        agents,
      );
      assert.isNull((yield* library.preferences({ projectId: other })).projectDefault);
      yield* storage.write({
        projectId: other,
        id: "conflict",
        revision: 0,
        name: "Another · 1 · agent",
        change: { type: "save", format: 1, graph: agents },
      });
      yield* library
        .importBundle({ ...copy, name: "Another", requestId: "blocked" })
        .pipe(Effect.flip);
      assert.isNull(yield* storage.get({ projectId: other, id: "blocked_0" }));
      yield* library
        .importBundle({
          ...copy,
          name: "Broken",
          requestId: "broken",
          bundle: { ...bundle, workflows: bundle.workflows.slice(0, 1) },
        })
        .pipe(Effect.flip);
      assert.isNull(yield* storage.get({ projectId: other, id: "broken_0" }));
    }).pipe(Effect.provide(runtime)),
);
