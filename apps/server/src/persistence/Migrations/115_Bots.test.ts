import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../Migrations.ts";

const insertThread = Effect.fn(function* (id: string, payloadJson: string) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO orchestration_v2_projection_threads (
      thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
      created_at, updated_at, payload_json
    ) VALUES (
      ${id}, 'project-1', ${id}, 'codex', 'full-access', 'default',
      '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', ${payloadJson}
    )
  `;
});
const threads = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{ readonly thread_id: string; readonly payload_json: string }>`
    SELECT thread_id, payload_json FROM orchestration_v2_projection_threads ORDER BY thread_id
  `;
});
const home = '{"bot":{"id":"bot-1","home":true}}';

it.effect("upgrades a database that holds a thread with a malformed payload", () =>
  Effect.gen(function* () {
    yield* runMigrations({ toMigrationInclusive: 114 });
    yield* insertThread("malformed", "{broken");

    yield* runMigrations();

    assert.deepEqual(yield* threads, [{ thread_id: "malformed", payload_json: "{broken" }]);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);

it.effect("re-guards the Home index on a database that ran the unguarded migration 115", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* runMigrations({ toMigrationInclusive: 117 });
    yield* sql`DROP INDEX bot_home`;
    yield* sql`
      CREATE UNIQUE INDEX bot_home
      ON orchestration_v2_projection_threads(json_extract(payload_json, '$.bot.id'))
      WHERE deleted_at IS NULL AND json_extract(payload_json, '$.bot.home') = 1
    `;
    yield* insertThread("home", home);

    yield* runMigrations();
    yield* insertThread("malformed", "{broken");
    yield* insertThread("project-chat", '{"bot":{"id":"bot-1","home":false}}');
    const duplicate = yield* insertThread("second-home", home).pipe(Effect.flip);

    assert.strictEqual(duplicate.reason._tag, "UniqueViolation");
    assert.deepEqual(
      (yield* threads).map((row) => row.thread_id),
      ["home", "malformed", "project-chat"],
    );
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
