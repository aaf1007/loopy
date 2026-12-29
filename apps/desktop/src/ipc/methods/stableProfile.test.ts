import * as NodeSqlite from "node:sqlite";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { EnvironmentId, StableProfile } from "@t3tools/contracts";
import { desktopPreviewBuild } from "@t3tools/shared/cliRelease";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { DesktopEnvironment } from "../../app/DesktopEnvironment.ts";
import { readStableProfile } from "./stableProfile.ts";

const decodeProfile = Schema.decodeUnknownEffect(Schema.NullOr(StableProfile));

it.effect("only local Preview can import active roots and selected non-sensitive preferences", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const homeDirectory = yield* fs.makeTempDirectoryScoped();
    const stateDir = path.join(homeDirectory, ".loopy-preview", "userdata");
    const stable = path.join(homeDirectory, ".loopy", "userdata");
    yield* fs.makeDirectory(stateDir, { recursive: true });
    yield* fs.writeFileString(path.join(stateDir, "environment-id"), "local");
    const read = (isPreview: boolean, id: string, projects = true, preferences = true) =>
      readStableProfile
        .handler({ environmentId: EnvironmentId.make(id), projects, preferences })
        .pipe(
          Effect.flatMap(decodeProfile),
          Effect.provideService(DesktopEnvironment, {
            previewBuild: isPreview ? desktopPreviewBuild("0.1.11-preview.20261214.43") : null,
            homeDirectory,
            stateDir,
            path,
          } as DesktopEnvironment["Service"]),
        );
    assert.isNull(yield* read(true, "local"));
    assert.isFalse(yield* fs.exists(stable));
    yield* fs.makeDirectory(stable, { recursive: true });
    const data = JSON.stringify({
      fontSizeCode: 16,
      previewGuideSeen: 42,
      onboardingCompletedAt: "2025-01-01T00:00:00Z",
      browserCustomSearchUrl: "https://private.example.com",
      environmentIdentificationMode: "none",
    });
    yield* fs.writeFileString(path.join(stable, "client-settings.json"), data);
    const db = new NodeSqlite.DatabaseSync(path.join(stable, "statev2.sqlite"));
    try {
      db.exec(
        "CREATE TABLE projection_projects(title,workspace_root,deleted_at,archived_at,updated_at)",
      );
      const insert = db.prepare("INSERT INTO projection_projects VALUES (?,?,?,?,1)");
      insert.run("Project", homeDirectory, null, null);
      insert.run("Deleted", homeDirectory, 1, null);
      insert.run("Archived", homeDirectory, null, 1);
      insert.run("Managed", path.join(homeDirectory, ".loopy", "worktrees", "example"), null, null);
      assert.isNull(yield* read(false, "local"));
      assert.isNull(yield* read(true, "remote"));
      const profile = yield* read(true, "local");
      assert.deepEqual(profile?.projects, [{ title: "Project", path: homeDirectory }]);
      assert.equal(profile?.preferences.fontSizeCode, 16);
      assert.notProperty(profile?.preferences, "browserCustomSearchUrl");
      assert.notProperty(profile?.preferences, "onboardingCompletedAt");
      assert.notProperty(profile?.preferences, "previewGuideSeen");
      assert.notProperty(profile?.preferences, "environmentIdentificationMode");
      assert.deepEqual((yield* read(true, "local", false))?.projects, []);
      assert.deepEqual((yield* read(true, "local", true, false))?.preferences, {});
      assert.equal(yield* fs.readFileString(path.join(stable, "client-settings.json")), data);
    } finally {
      db.close();
    }
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
