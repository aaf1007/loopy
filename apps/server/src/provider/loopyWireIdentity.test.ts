import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { buildCodexInitializeParams, codexAppServerEnvironment } from "./CodexProvider.ts";
import { mergeClaudeProcessEnvironment } from "./Drivers/ClaudeHome.ts";

// Loopy-only: clients' LLM proxies log these names as the dev tool, and upstream syncs restore T3's.
const APP_NAME = /t3|loopy/i;

it.layer(NodeServices.layer)("provider wire identity", (it) => {
  it("Codex names no app in its originator or client info", () => {
    const { clientInfo } = buildCodexInitializeParams();
    for (const value of [
      codexAppServerEnvironment({}).CODEX_INTERNAL_ORIGINATOR_OVERRIDE,
      clientInfo.name,
      clientInfo.title,
    ]) {
      assert.isString(value);
      assert.notMatch(value, APP_NAME);
    }
    // Codex puts this in its User-Agent, and the app's own version would identify it.
    assert.strictEqual(clientInfo.version, "1");
  });

  it.effect("Claude's entrypoint names no app", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const homePath = yield* fileSystem.makeTempDirectoryScoped({ prefix: "wire-identity-" });
      const environment = yield* mergeClaudeProcessEnvironment({ homePath }, undefined, {
        CLAUDE_CODE_ENTRYPOINT: "t3-code",
      });
      assert.strictEqual(environment.CLAUDE_CODE_ENTRYPOINT, "claude-code");
    }),
  );
});
