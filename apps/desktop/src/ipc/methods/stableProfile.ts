// @effect-diagnostics nodeBuiltinImport:off - Opens the Stable project projection in SQLite read-only mode.
import * as NodeSqlite from "node:sqlite";
import { StableImportSelection, StablePreferences, StableProfile } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { DesktopEnvironment } from "../../app/DesktopEnvironment.ts";
import { readClientSettings } from "../../settings/DesktopClientSettings.ts";
import { READ_STABLE_PROFILE_CHANNEL } from "../channels.ts";
import { makeIpcMethod } from "../DesktopIpc.ts";
import { getHostEnvironmentId } from "./localEnvironment.ts";

const decodePreferences = Schema.decodeUnknownEffect(StablePreferences);
const decodeProjects = Schema.decodeUnknownEffect(StableProfile.fields.projects);

class StableProjectsReadError extends Schema.TaggedError<StableProjectsReadError>()(
  "StableProjectsReadError",
  { cause: Schema.Defect() },
) {}

const readProjects = (database: string) => {
  const db = new NodeSqlite.DatabaseSync(database, { readOnly: true });
  try {
    return db
      .prepare(`
      SELECT title, workspace_root AS path FROM projection_projects
      WHERE deleted_at IS NULL AND archived_at IS NULL ORDER BY updated_at DESC
    `)
      .all();
  } finally {
    db.close();
  }
};

export const readStableProfile = makeIpcMethod({
  channel: READ_STABLE_PROFILE_CHANNEL,
  payload: StableImportSelection,
  result: Schema.NullOr(StableProfile),
  handler: Effect.fn("desktop.ipc.readStableProfile")(function* (selection) {
    const env = yield* DesktopEnvironment;
    if (
      env.previewBuild?.channel !== "preview" ||
      selection.environmentId !== (yield* getHostEnvironmentId.handler(undefined))
    )
      return null;
    const fs = yield* FileSystem.FileSystem;
    const stable = env.path.join(env.homeDirectory, ".loopy", "userdata");
    const database = env.path.join(stable, "statev2.sqlite");
    const settings = selection.preferences
      ? yield* readClientSettings(fs, env.path.join(stable, "client-settings.json"))
      : Option.none();
    const preferences = yield* decodePreferences(Option.getOrElse(settings, () => ({})));
    const rows =
      selection.projects && (yield* fs.exists(database))
        ? yield* Effect.try({
            try: () => readProjects(database),
            catch: (cause) => new StableProjectsReadError({ cause }),
          })
        : [];
    if (rows.length === 0 && Option.isNone(settings)) return null;
    const projects = yield* decodeProjects(rows);
    const worktrees = env.path.join(env.homeDirectory, ".loopy", "worktrees");
    return {
      preferences,
      projects: projects.filter(
        ({ path }) =>
          env.path.isAbsolute(path) && !env.path.resolve(path).startsWith(worktrees + env.path.sep),
      ),
    };
  }),
});
