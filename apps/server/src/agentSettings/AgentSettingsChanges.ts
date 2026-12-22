import {
  type AgentSettingsChange,
  AgentSettingsChangeError,
  type AgentSettingsChangeFailure,
  AgentSettingsChangeId,
  type AgentSettingsChangeList,
  AgentSettingsChangeSource,
  type AgentSettingsUndoResult,
  type AuthEnvironmentScope,
  CommandId,
  type EnvironmentAuthorizationError,
  IsoDateTime,
  NonNegativeInt,
  type Project,
  type ServerSettings,
  type ServerSettingsError,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { rpcAuthorizationError } from "../auth/RpcAuthorization.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettingsService from "../serverSettings.ts";
import {
  AgentSettingsEdit,
  type EnvironmentEdit,
  environmentEdit,
  environmentRestore,
  narrowEdit,
  projectEdit,
  scopesForEdit,
  showEdit,
} from "./agentSettingsEdit.ts";

/** Past this the oldest change can no longer be undone, and the next one says so. */
export const MAX_PENDING_CHANGES = 50;

const StoredChange = Schema.Struct({
  id: AgentSettingsChangeId,
  createdAt: IsoDateTime,
  source: AgentSettingsChangeSource,
  edit: AgentSettingsEdit,
  /** An Undo put back the rest, and left these because they no longer held the agent's value. */
  changedSince: Schema.Boolean,
  olderDropped: NonNegativeInt,
});
type StoredChange = typeof StoredChange.Type;

const decodeChange = Schema.decodeUnknownOption(Schema.fromJsonString(StoredChange));
const encodeChange = Schema.encodeEffect(Schema.fromJsonString(StoredChange));

interface AnswerInput {
  readonly changeId: AgentSettingsChangeId;
  readonly scopes: ReadonlyArray<AuthEnvironmentScope>;
}

/**
 * The settings agents changed that the user has yet to undo or keep. Agents' edits go through
 * here; what Undo needs stays on the server, and a session sees and answers only the changes it
 * could have made itself.
 */
export class AgentSettingsChanges extends Context.Service<
  AgentSettingsChanges,
  {
    readonly updateProject: (
      input: ProjectService.ProjectUpdateInput,
      source: AgentSettingsChangeSource,
    ) => Effect.Effect<Project, ProjectService.ProjectServiceError>;
    readonly updatePreferences: (
      patch: ServerSettingsPatch,
      source: AgentSettingsChangeSource,
    ) => Effect.Effect<ServerSettings, ServerSettingsError>;
    /** Puts back each setting that still holds the agent's value; the rest stay pending. */
    readonly undo: (
      input: AnswerInput,
    ) => Effect.Effect<
      AgentSettingsUndoResult,
      AgentSettingsChangeError | EnvironmentAuthorizationError
    >;
    readonly keep: (
      input: AnswerInput,
    ) => Effect.Effect<void, AgentSettingsChangeError | EnvironmentAuthorizationError>;
    readonly pending: (
      scopes: ReadonlyArray<AuthEnvironmentScope>,
    ) => Stream.Stream<AgentSettingsChangeList>;
  }
>()("t3/agentSettings/AgentSettingsChanges") {}

const show = ({ id, createdAt, source, edit, ...change }: StoredChange): AgentSettingsChange => ({
  id,
  createdAt,
  source,
  target:
    edit.type === "project"
      ? { type: "project", projectId: edit.projectId, title: edit.title }
      : { type: "environment" },
  fields: showEdit(edit).map((field) =>
    change.changedSince ? { ...field, changedSince: true } : field,
  ),
  ...(change.olderDropped === 0 ? {} : { olderDropped: change.olderDropped }),
});

const withinLimit = (changes: ReadonlyArray<StoredChange>): ReadonlyArray<StoredChange> => {
  const [oldest, next, ...rest] = changes;
  return changes.length <= MAX_PENDING_CHANGES || oldest === undefined || next === undefined
    ? changes
    : withinLimit([
        { ...next, olderDropped: next.olderDropped + oldest.olderDropped + 1 },
        ...rest,
      ]);
};

const failed = (reason: AgentSettingsChangeFailure) => new AgentSettingsChangeError({ reason });

const projectFailure = (error: ProjectService.ProjectServiceError) => {
  if (error._tag === "ProjectNotFoundError") return failed("project_missing");
  return error._tag === "ProjectConflictError" ||
    error._tag === "ProjectInvalidError" ||
    (error._tag === "ProjectOperationError" && error.operation === "normalize-workspace")
    ? failed("folder_unavailable")
    : failed("failed");
};

export const make = Effect.gen(function* () {
  const projects = yield* ProjectService.ProjectService;
  const settings = yield* ServerSettingsService.ServerSettingsService;
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  // Held across a whole Undo or Keep, so two clients can't both answer one change. Recording runs
  // under a project's or the settings' lock, which Undo takes too, so it must not wait for this.
  const answering = yield* Semaphore.make(1);
  // Innermost: nothing else is locked while it is held.
  const storing = yield* Semaphore.make(1);

  const stored = yield* sql<{ readonly id: string; readonly record_json: string }>`
    SELECT id, record_json FROM agent_settings_changes ORDER BY sequence
  `.pipe(
    Effect.flatMap(
      Effect.forEach((row) => {
        const change = decodeChange(row.record_json);
        return Option.isSome(change)
          ? Effect.succeed([change.value])
          : Effect.logWarning("Skipped an unreadable agent settings change", {
              changeId: row.id,
            }).pipe(Effect.as([]));
      }),
    ),
    Effect.map((rows) => rows.flat()),
    Effect.catch(() =>
      Effect.logWarning("Could not read the pending agent settings changes").pipe(
        Effect.as([] as ReadonlyArray<StoredChange>),
      ),
    ),
  );
  const changes = yield* SubscriptionRef.make<ReadonlyArray<StoredChange>>(stored);

  const persist = Effect.fn("AgentSettingsChanges.persist")(function* (
    previous: ReadonlyArray<StoredChange>,
    next: ReadonlyArray<StoredChange>,
  ) {
    const removed = previous.filter((change) => !next.some(({ id }) => id === change.id));
    const written = yield* Effect.forEach(
      next.filter((change) => !previous.includes(change)),
      (change) => encodeChange(change).pipe(Effect.map((record) => ({ id: change.id, record }))),
    );
    yield* sql.withTransaction(
      Effect.gen(function* () {
        for (const { id } of removed)
          yield* sql`DELETE FROM agent_settings_changes WHERE id = ${id}`;
        for (const { id, record } of written)
          yield* sql`
            INSERT INTO agent_settings_changes (id, record_json) VALUES (${id}, ${record})
            ON CONFLICT (id) DO UPDATE SET record_json = excluded.record_json
          `;
      }),
    );
  });

  // The settings are already written, so a failed save must neither fail the call that changed
  // them nor hide the change: clients still get it until the server restarts.
  const store = (update: (pending: ReadonlyArray<StoredChange>) => ReadonlyArray<StoredChange>) =>
    storing.withPermits(1)(
      Effect.gen(function* () {
        const previous = yield* SubscriptionRef.get(changes);
        const next = update(previous);
        yield* persist(previous, next).pipe(
          // The cause can quote the record, which holds what clients must not see.
          Effect.catch(() => Effect.logWarning("Could not save the agent settings changes")),
        );
        yield* SubscriptionRef.set(changes, next);
      }).pipe(Effect.uninterruptible),
    );

  const record = Effect.fn("AgentSettingsChanges.record")(function* (
    edit: AgentSettingsEdit | null,
    source: AgentSettingsChangeSource,
  ) {
    if (edit === null) return;
    const change: StoredChange = {
      id: AgentSettingsChangeId.make(yield* random.uuidV4()),
      createdAt: DateTime.formatIso(yield* DateTime.now),
      source,
      edit,
      changedSince: false,
      olderDropped: 0,
    };
    yield* store((pending) => withinLimit([...pending, change]));
  });

  const answerable = (scopes: ReadonlyArray<AuthEnvironmentScope>, change: StoredChange) =>
    scopesForEdit(change.edit).every((scope) => scopes.includes(scope));

  const find = Effect.fn("AgentSettingsChanges.find")(function* ({
    changeId,
    scopes,
  }: AnswerInput) {
    const change = (yield* SubscriptionRef.get(changes)).find(({ id }) => id === changeId);
    if (change === undefined) return yield* failed("answered");
    const missing = scopesForEdit(change.edit).find((scope) => !scopes.includes(scope));
    if (missing !== undefined) return yield* rpcAuthorizationError(missing);
    return change;
  });

  const restoreEnvironment = Effect.fn("AgentSettingsChanges.restoreEnvironment")(function* (
    edit: EnvironmentEdit,
  ) {
    let changedSince: ReadonlyArray<string> = [];
    yield* settings.updateSettingsFrom((current) => {
      const restore = environmentRestore(edit, current);
      changedSince = restore.changedSince;
      return restore.patch;
    });
    return changedSince;
  });

  return AgentSettingsChanges.of({
    updateProject: Effect.fn("AgentSettingsChanges.updateProject")((input, source) =>
      projects.update(input, ({ before, after }) =>
        record(projectEdit(input.projectId, before, after), source),
      ),
    ),
    updatePreferences: Effect.fn("AgentSettingsChanges.updatePreferences")((patch, source) =>
      settings.updateSettingsFrom(
        () => patch,
        ({ before, after }) => record(environmentEdit(before, after), source),
      ),
    ),
    undo: Effect.fn("AgentSettingsChanges.undo")(function* (input) {
      const { id, edit } = yield* find(input);
      const changedSince = yield* edit.type === "project"
        ? projects
            .restore({
              // A new command each time: a retry must not replay the last attempt's receipt.
              commandId: CommandId.make(`agent-settings-undo:${yield* random.uuidV4()}`),
              projectId: edit.projectId,
              before: edit.before,
              after: edit.after,
            })
            .pipe(
              Effect.map((restored) => restored.changedSince),
              Effect.mapError(projectFailure),
            )
        : restoreEnvironment(edit).pipe(
            Effect.mapError((error) =>
              failed(error.operation === "write-managed-setting" ? "managed" : "failed"),
            ),
          );
      yield* store((pending) =>
        pending.flatMap((change) =>
          change.id !== id
            ? [change]
            : changedSince.length === 0
              ? []
              : [{ ...change, edit: narrowEdit(edit, changedSince), changedSince: true }],
        ),
      );
      return { changedSince: changedSince.length };
    }, answering.withPermits(1)),
    keep: Effect.fn("AgentSettingsChanges.keep")(function* (input) {
      const { id } = yield* find(input);
      yield* store((pending) => pending.filter((change) => change.id !== id));
    }, answering.withPermits(1)),
    pending: (scopes) =>
      SubscriptionRef.changes(changes).pipe(
        Stream.map((pending) => pending.filter((change) => answerable(scopes, change))),
        // A session learns nothing from changes it may not see, not even that there was one.
        Stream.changesWith(
          (left, right) =>
            left.length === right.length && left.every((change, index) => change === right[index]),
        ),
        Stream.map((pending) => pending.map(show)),
      ),
  });
});

export const layer = Layer.effect(AgentSettingsChanges, make);
