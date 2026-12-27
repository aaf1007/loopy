import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { _electron, type ElectronApplication, type Page } from "playwright-core";

import { APP_DIR } from "../e2e.config.ts";
import { run, ScenarioError } from "./shell.ts";
import { prepareHome, SCENARIO_MACHINE_ENV } from "./start-app.ts";
import { makeState, runPromise, type T3State } from "./t3.ts";

interface Desktop {
  readonly app: ElectronApplication;
  readonly page: Page;
  readonly window: Awaited<ReturnType<ElectronApplication["browserWindow"]>>;
  readonly replay: T3State;
}

const closeDesktop = Effect.fn("desktop.close")(function* (app: ElectronApplication) {
  const child = app.process();
  yield* Effect.tryPromise({
    try: () => app.close(),
    catch: (cause) => new ScenarioError({ message: `Electron close failed: ${cause}` }),
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.catch(() => Effect.sync(() => child.kill("SIGKILL"))),
  );
});

/** Runs a check against the built Electron shell and its own backend. */
export function withDesktop(check: (desktop: Desktop) => Promise<void>) {
  return runPromise(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const node = yield* HostProcess.ExecutablePath;
      const desktop = path.join(APP_DIR, "apps/desktop");
      const executable = yield* run(node, ["scripts/ensure-electron-runtime.mjs"], {
        cwd: desktop,
      });
      const profile = yield* fs.makeTempDirectoryScoped({ prefix: "loopy-electron-" });
      const home = path.join(profile, "t3");
      yield* prepareHome(home, {
        replayAgentPath: path.join(APP_DIR, "apps/server/scripts/dev-replay-agent.ts"),
      });
      yield* fs.writeFileString(
        path.join(home, "userdata/client-settings.json"),
        '{"onboardingCompletedAt":"2026-01-01T00:00:00.000Z"}',
      );
      // T3CODE_HOME isolates the server. Electron also needs a separate OS profile and keychain.
      const env = {
        ...SCENARIO_MACHINE_ENV,
        PATH: (yield* HostProcess.Environment).PATH ?? path.dirname(node),
        HOME: profile,
        USERPROFILE: profile,
        APPDATA: path.join(profile, "AppData"),
        XDG_CONFIG_HOME: path.join(profile, ".config"),
        XDG_DATA_HOME: path.join(profile, ".local/share"),
        T3CODE_HOME: home,
        T3CODE_TELEMETRY_ENABLED: "false",
        T3CODE_DISABLE_AUTO_UPDATE: "true",
      };
      const app = yield* Effect.acquireRelease(
        Effect.tryPromise({
          try: () =>
            _electron.launch({
              executablePath: executable.stdout.trim(),
              args: [desktop, "--use-mock-keychain"],
              env,
              timeout: 60_000,
            }),
          catch: (cause) => new ScenarioError({ message: `Electron launch failed: ${cause}` }),
        }),
        closeDesktop,
      );
      yield* Effect.tryPromise({
        try: async () => {
          const page = await app.firstWindow({ timeout: 60_000 });
          page.setDefaultTimeout(15_000);
          await page.waitForFunction(() => "desktopBridge" in globalThis);
          const window = await app.browserWindow(page);
          await check({ app, page, window, replay: makeState(home, env).state });
        },
        catch: (cause) => new ScenarioError({ message: `Desktop check failed: ${cause}` }),
      });
    }).pipe(Effect.scoped),
  );
}
