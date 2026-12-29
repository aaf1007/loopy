import * as NodePath from "@effect/platform-node/NodePath";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import * as DesktopConfig from "./DesktopConfig.ts";

const defaultInput = {
  dirname: "/repo/apps/desktop/dist-electron",
  homeDirectory: "/Users/alice",
  platform: "darwin",
  processArch: "arm64",
  appVersion: "0.0.22",
  appPath: "/Applications/T3 Code.app/Contents/Resources/app.asar",
  isPackaged: false,
  resourcesPath: "/Applications/T3 Code.app/Contents/Resources",
  runningUnderArm64Translation: false,
} satisfies DesktopEnvironment.MakeDesktopEnvironmentInput;

const layerEnvironment = (
  overrides: Partial<DesktopEnvironment.MakeDesktopEnvironmentInput> = {},
  env: Record<string, string | undefined> = {},
) =>
  DesktopEnvironment.layer({
    ...defaultInput,
    ...overrides,
  }).pipe(
    Layer.provide(
      Layer.mergeAll(NodeServices.layer, NodePath.layerPosix, DesktopConfig.layerTest(env)),
    ),
  );

const makeEnvironment = (
  overrides: Partial<DesktopEnvironment.MakeDesktopEnvironmentInput> = {},
  env: Record<string, string | undefined> = {},
) => DesktopEnvironment.DesktopEnvironment.pipe(Effect.provide(layerEnvironment(overrides, env)));

describe("DesktopEnvironment", () => {
  it.effect.each(["preview", "labs"] as const)(
    "keeps packaged %s isolated even when launched from another Loopy terminal",
    (channel) =>
      Effect.gen(function* () {
        const preview = yield* makeEnvironment(
          { isPackaged: true, appVersion: `0.1.11-${channel}.20261214.43` },
          {
            T3CODE_HOME: "/Users/alice/.loopy",
            T3CODE_PORT: "3773",
            T3CODE_COMMIT_HASH: "badabc123",
            VITE_DEV_SERVER_URL: "http://localhost:5173",
            T3CODE_DESKTOP_APP_USER_MODEL_ID: "io.github.aaf1007.loopy",
          },
        );
        assert.equal(preview.baseDir, `/Users/alice/.loopy-${channel}`);
        assert.equal(preview.stateDir, `/Users/alice/.loopy-${channel}/userdata`);
        assert.equal(preview.appUserModelId, `io.github.aaf1007.loopy.${channel}`);
        assert.isTrue(Option.isNone(preview.configuredBackendPort));
        assert.isTrue(Option.isNone(preview.commitHashOverride));
        assert.isFalse(preview.isDevelopment);
      }),
  );

  it.effect("uses the packaged Windows server sidecar as the backend root", () =>
    Effect.gen(function* () {
      const environment = yield* makeEnvironment({
        platform: "win32",
        isPackaged: true,
        appPath: "/install/resources/app.asar",
        resourcesPath: "/install/resources",
      });

      assert.equal(environment.appRoot, "/install/resources/app.asar");
      assert.equal(environment.serverRoot, "/install/resources/server.asar");
      assert.equal(
        environment.backendEntryPath,
        "/install/resources/server.asar/apps/server/dist/bin.mjs",
      );
      assert.equal(
        environment.clientAssetsDir,
        "/install/resources/server.asar/apps/server/dist/client",
      );
    }),
  );

  it.effect("keeps implicit development state and OS identity separate from production", () =>
    Effect.gen(function* () {
      const development = yield* makeEnvironment(
        {},
        { VITE_DEV_SERVER_URL: "http://localhost:5173" },
      );
      const production = yield* makeEnvironment();

      assert.equal(development.stateDir, "/Users/alice/.loopy/dev");
      assert.equal(production.stateDir, "/Users/alice/.loopy/userdata");
      assert.equal(development.appUserModelId, "io.github.aaf1007.loopy.dev");
      assert.equal(production.appUserModelId, "io.github.aaf1007.loopy");
      assert.equal(
        development.linuxDesktopEntryName,
        "io.github.aaf1007.Loopy.Development.desktop",
      );
      assert.equal(production.linuxDesktopEntryName, "io.github.aaf1007.Loopy.desktop");
    }),
  );
});
