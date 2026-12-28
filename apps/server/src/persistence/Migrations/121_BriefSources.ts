import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE bot_brief_checks (
    bot_id TEXT NOT NULL, source TEXT NOT NULL, source_revision INTEGER NOT NULL, checked_at TEXT NOT NULL,
    PRIMARY KEY (bot_id, source, source_revision)
  )`;
  yield* sql`CREATE TABLE bot_private_drafts (
    bot_id TEXT NOT NULL, source TEXT NOT NULL, source_revision INTEGER NOT NULL,
    entry TEXT NOT NULL, entry_revision INTEGER NOT NULL, version INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL, body TEXT NOT NULL, calendar_context TEXT, updated_at TEXT NOT NULL,
    UNIQUE (bot_id, source, source_revision, entry)
  )`;
});
