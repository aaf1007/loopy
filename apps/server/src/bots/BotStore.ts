import {
  BotAssignmentMember,
  BotConnector,
  BotError,
  BotNoteMetadata,
  BotMembership,
  BotMemoryActivity,
  type BotProcedure,
  type ProjectId,
  BotSettings,
  BotStarter,
  BotTurnInfo,
  ThreadId,
  type BotConnectorSummary,
  type BotNote,
  type BotWriteResult,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { observePractice } from "./ProjectPractice.ts";
import { ServerConfig } from "../config.ts";
import { removeEmptyDirectory } from "../vcs/removeEmptyDirectory.ts";

const Id = Schema.String.check(Schema.isUUID());
const StoredProfile = Schema.Struct({
  ...BotSettings.fields,
  localSearch: Schema.optionalKey(Schema.Boolean),
  membership: Schema.optionalKey(BotMembership),
  starter: Schema.optionalKey(BotStarter),
  id: Id,
  revision: Schema.Int,
  workRevision: Schema.optionalKey(Schema.Int),
  soulVersion: Id,
  notes: Schema.Array(BotNoteMetadata),
});
export type StoredProfile = typeof StoredProfile.Type;

const decodeTeam = Schema.decodeEffect(Schema.Array(BotAssignmentMember));
const decodeProfile = Schema.decodeEffect(Schema.fromJsonString(StoredProfile));
const encodeProfile = Schema.encodeEffect(Schema.fromJsonString(StoredProfile));
const decodeConnector = Schema.decodeEffect(Schema.fromJsonString(BotConnector));
const encodeConnector = Schema.encodeEffect(Schema.fromJsonString(BotConnector));
const decodeActivity = Schema.decodeEffect(Schema.fromJsonString(BotMemoryActivity));
const decodeTurn = Schema.decodeEffect(Schema.fromJsonString(BotTurnInfo));
const encodeTurn = Schema.encodeEffect(Schema.fromJsonString(BotTurnInfo));
const isBotError = Schema.is(BotError);
const storageError = (error: unknown) =>
  isBotError(error)
    ? error
    : new BotError({
        code: "storage",
        message: "Loopy could not access the bot’s files or settings on this host.",
      });
export const conflict = () =>
  new BotError({
    code: "conflict",
    message: "This changed on another device. Reopen it before editing.",
  });
const missing = () =>
  new BotError({
    code: "missing",
    message: "This bot or connector is no longer available on this host.",
  });

export const makeBotStore = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig;
  const directory = path.join(stateDir, "bots");
  const changed = yield* SubscriptionRef.make(0);
  const notify = SubscriptionRef.update(changed, (revision) => revision + 1);
  const prepareDirectory = fs
    .makeDirectory(directory, { recursive: true, mode: 0o700 })
    .pipe(Effect.mapError(storageError));

  // Commit the version pointer only after the whole file exists. An interrupted edit leaves the previous version readable.
  const writeText = Effect.fn("BotStore.writeText")(function* (
    id: string,
    version: string,
    name: "SOUL.md" | "MEMORY.md",
    text: string,
  ) {
    const folder = path.join(directory, id, version);
    yield* fs.makeDirectory(folder, { recursive: true, mode: 0o700 });
    yield* fs.writeFileString(path.join(folder, name), text, { mode: 0o600, flag: "wx" });
  }, Effect.mapError(storageError));
  const readSoul = (profile: StoredProfile) =>
    fs
      .readFileString(path.join(directory, profile.id, profile.soulVersion, "SOUL.md"))
      .pipe(Effect.mapError(storageError));
  const readNotes = (
    id: string,
    notes: readonly BotNoteMetadata[],
  ): Effect.Effect<readonly BotNote[], BotError> =>
    Effect.forEach(
      notes,
      (note) =>
        fs.readFileString(path.join(directory, id, note.version, "MEMORY.md")).pipe(
          Effect.map((text) => ({ ...note, text })),
          Effect.mapError(storageError),
        ),
      { concurrency: 4 },
    );
  const removeNoteFile = Effect.fn("BotStore.removeNoteFile")(function* (
    id: string,
    version: string,
  ) {
    const folder = path.join(directory, id, version);
    yield* fs.remove(path.join(folder, "MEMORY.md"), { force: true });
    yield* removeEmptyDirectory(folder).pipe(Effect.ignore);
  });
  const finishDeletion = Effect.fn("BotStore.finishDeletion")(
    function* (id: string, version: string) {
      yield* removeNoteFile(id, version);
      yield* sql`DELETE FROM bot_memory_deletions WHERE bot_id=${id} AND version=${version}`;
    },
    Effect.mapError(
      () =>
        new BotError({
          code: "storage",
          message:
            "The note is out of memory. Loopy will retry deleting its file when the host restarts.",
        }),
    ),
  );
  // A quit between the database commit and unlink must never make a bot unreadable.
  const resumeDeletions = Effect.gen(function* () {
    const rows = yield* sql<{
      bot_id: string;
      version: string;
    }>`SELECT bot_id, version FROM bot_memory_deletions`;
    const validId = Schema.is(Id);
    for (const { bot_id, version } of rows) {
      if (validId(bot_id) && validId(version))
        yield* finishDeletion(bot_id, version).pipe(
          Effect.catch((error) => Effect.logWarning(error.message)),
        );
    }
  });

  const profile = Effect.fn("BotStore.profile")(function* (id: string) {
    const [row] = yield* sql<{
      profile_json: string;
    }>`SELECT profile_json FROM bot_profiles WHERE id=${id}`;
    if (!row) return yield* missing();
    return yield* decodeProfile(row.profile_json);
  }, Effect.mapError(storageError));
  const profiles = Effect.fn("BotStore.profiles")(function* () {
    const rows = yield* sql<{
      profile_json: string;
    }>`SELECT profile_json FROM bot_profiles ORDER BY json_extract(profile_json, '$.name') COLLATE NOCASE, id`;
    return yield* Effect.forEach(rows, (row) => decodeProfile(row.profile_json));
  }, Effect.mapError(storageError));
  const codingTeam = Effect.fn("BotStore.codingTeam")(function* (leadId: string) {
    const members = yield* sql<BotAssignmentMember>`SELECT id, revision,
        json_extract(profile_json, '$.name') AS name,
        json_extract(profile_json, '$.membership.role') AS role
      FROM bot_profiles WHERE json_extract(profile_json, '$.membership.leadId') = ${leadId}
        AND json_extract(profile_json, '$.enabled') = 1
        AND json_extract(profile_json, '$.kind') = 'coding'
        AND json_array_length(profile_json, '$.grants') = 0
      ORDER BY name COLLATE NOCASE, id LIMIT 12`;
    return yield* decodeTeam(members);
  }, Effect.mapError(storageError));
  const homes = Effect.fn("BotStore.homes")(function* () {
    const rows = yield* sql<{ id: string; thread_id: string }>`
      SELECT json_extract(payload_json, '$.bot.id') AS id, thread_id
      FROM orchestration_v2_projection_threads
      WHERE deleted_at IS NULL
        AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.bot.home') = 1 ELSE 0 END
    `;
    return new Map(rows.map((row) => [row.id, ThreadId.make(row.thread_id)]));
  }, Effect.mapError(storageError));
  const saveProfile = Effect.fn("BotStore.saveProfile")(function* (next: StoredProfile) {
    const value = yield* encodeProfile(next);
    const rows =
      next.revision === 1
        ? yield* sql`INSERT INTO bot_profiles (id, revision, profile_json)
          SELECT ${next.id}, 1, ${value}
          WHERE NOT EXISTS (
            SELECT 1 FROM bot_profiles WHERE json_extract(profile_json, '$.starter') = ${next.starter ?? null}
          ) RETURNING id`
        : yield* sql`UPDATE bot_profiles SET revision=${next.revision}, profile_json=${value}
          WHERE id=${next.id} AND revision=${next.revision - 1} RETURNING id`;
    if (rows.length === 0) return yield* conflict();
    yield* sql.afterCommit(notify);
    return { id: next.id, revision: next.revision };
  }, Effect.mapError(storageError));
  const saveMemory = (
    next: StoredProfile,
    event?: Omit<BotMemoryActivity, "runId"> & {
      threadId: ThreadId;
      projectId: ProjectId | null;
    },
    offer?: BotProcedure,
  ) => {
    if (!event && !offer) return saveProfile(next);
    return sql
      .withTransaction(
        Effect.gen(function* () {
          const result = yield* saveProfile(next);
          if (offer) {
            const rows =
              yield* sql`UPDATE bot_turns SET info_json=json_set(info_json,'$.practice.offered',1)
              WHERE run_id=${offer.evidence[0].runId} AND json_extract(info_json,'$.id')=${next.id}
              AND NOT EXISTS (SELECT 1 FROM bot_checks WHERE bot_id=${next.id} AND json_extract(payload,'$.paused')=1)
              RETURNING run_id`;
            if (!rows.length) return yield* conflict();
          }
          if (!event) return result;
          // Coalesce edits between messages. Only the final action can explain the next reply.
          yield* sql`UPDATE bot_turns SET info_json = json_set(info_json, '$.memoryChange',
        json_object('runId',run_id,'action',${event.action},'createdAt',${event.createdAt}))
        WHERE rowid = (SELECT rowid FROM bot_turns WHERE thread_id=${event.threadId} ORDER BY rowid DESC LIMIT 1)
         AND json_extract(info_json, '$.id') = ${next.id}
         AND (${event.projectId} IS NULL OR json_extract(info_json,'$.projectId') = ${event.projectId})`;
          return result;
        }),
      )
      .pipe(Effect.mapError(storageError));
  };
  const deleteNote = Effect.fn("BotStore.deleteNote")(function* (
    next: StoredProfile,
    version: string,
  ) {
    const saved = yield* sql.withTransaction(
      Effect.gen(function* () {
        const result = yield* saveProfile(next);
        yield* sql`INSERT INTO bot_memory_deletions (bot_id, version) VALUES (${next.id}, ${version})`;
        return result;
      }),
    );
    yield* finishDeletion(next.id, version);
    return saved;
  }, Effect.mapError(storageError));
  const connector = Effect.fn("BotStore.connector")(function* (id: string) {
    const [row] = yield* sql<{
      connector_json: string;
    }>`SELECT connector_json FROM bot_connectors WHERE id=${id}`;
    if (!row) return yield* missing();
    return yield* decodeConnector(row.connector_json);
  }, Effect.mapError(storageError));
  const connectors = Effect.fn("BotStore.connectors")(function* () {
    return yield* sql<BotConnectorSummary>`
      SELECT id, revision, json_extract(connector_json, '$.name') AS name,
        json_extract(connector_json, '$.type') AS type, json_extract(connector_json, '$.app') AS app
      FROM bot_connectors ORDER BY name COLLATE NOCASE
    `;
  }, Effect.mapError(storageError));
  const saveConnector = Effect.fn("BotStore.saveConnector")(function* (next: BotConnector) {
    const value = yield* encodeConnector(next);
    const rows =
      next.revision === 1
        ? yield* sql`INSERT INTO bot_connectors (id, revision, connector_json) VALUES (${next.id}, 1, ${value}) RETURNING id`
        : yield* sql`UPDATE bot_connectors SET revision=${next.revision}, connector_json=${value}
          WHERE id=${next.id} AND revision=${next.revision - 1} RETURNING id`;
    if (rows.length === 0) return yield* conflict();
    yield* notify;
    return { id: next.id, revision: next.revision };
  }, Effect.mapError(storageError));
  const disconnect = Effect.fn("BotStore.disconnect")(function* ({ id, revision }: BotWriteResult) {
    const rows =
      yield* sql`DELETE FROM bot_connectors WHERE id=${id} AND revision=${revision} RETURNING id`;
    if (rows.length === 0) return yield* conflict();
    yield* notify;
    return { id, revision };
  }, Effect.mapError(storageError));
  const recordTurn = Effect.fn("BotStore.recordTurn")(
    function* (threadId: ThreadId, info: BotTurnInfo, verify: Effect.Effect<boolean, BotError>) {
      if (!(yield* verify)) return yield* conflict();
      const value = yield* encodeTurn(info);
      yield* sql`INSERT OR REPLACE INTO bot_turns (thread_id, run_id, info_json) VALUES (${threadId}, ${info.runId}, ${value})`;
    },
    sql.withTransaction,
    Effect.mapError(storageError),
  );
  const isPrivateWorker = Effect.fn("BotStore.isPrivateWorker")(function* (threadId: ThreadId) {
    const rows = yield* sql`SELECT 1 FROM project_repairs WHERE worker_id=${threadId}
      UNION ALL SELECT 1 FROM private_fixes WHERE worker_id=${threadId} LIMIT 1`;
    return rows.length > 0;
  }, Effect.mapError(storageError));
  const lastTurn = Effect.fn("BotStore.lastTurn")(function* (
    threadId: ThreadId,
    historyFor?: string,
  ) {
    const [row] = yield* sql<{
      info_json: string;
    }>`SELECT info_json FROM bot_turns WHERE thread_id=${threadId} ORDER BY rowid DESC LIMIT 1`;
    if (!row) return null;
    const result = yield* decodeTurn(row.info_json);
    if (!historyFor) return result;
    if (result.id !== historyFor) return null;
    const rows = yield* sql<{
      change: string;
    }>`SELECT json_extract(info_json, '$.memoryChange') AS change FROM (
      SELECT info_json FROM bot_turns WHERE thread_id=${threadId} ORDER BY rowid DESC LIMIT 64
    ) WHERE json_extract(info_json, '$.id')=${historyFor} AND json_type(info_json, '$.memoryChange')='object'`;
    return {
      ...result,
      memoryChanges: yield* Effect.forEach(rows, (entry) => decodeActivity(entry.change)),
    };
  }, Effect.mapError(storageError));
  return {
    directory,
    prepareDirectory,
    changes: SubscriptionRef.changes(changed),
    notify,
    profile,
    profiles,
    codingTeam,
    homes,
    writeText,
    readSoul,
    readNotes,
    discardSuggestion: (id: string, version: string) =>
      removeNoteFile(id, version).pipe(Effect.ignore),
    resumeDeletions,
    saveMemory,
    deleteNote,
    saveProfile,
    connector,
    connectors,
    saveConnector,
    disconnect,
    recordTurn,
    observePractice: (scope: Parameters<typeof observePractice>[1]) =>
      observePractice(sql, scope).pipe(sql.withTransaction, Effect.mapError(storageError)),
    isPrivateWorker,
    lastTurn,
  };
});
export type BotStore = Effect.Success<typeof makeBotStore>;
