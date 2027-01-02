import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import { account, inScratch, installation } from "../src/accounts.ts";

function fake(home: string, engine: "codex" | "claude", body: string) {
  const folder = NodePath.join(home, ".local/bin");
  NodeFS.mkdirSync(folder, { recursive: true });
  NodeFS.writeFileSync(NodePath.join(folder, engine), "#!/bin/sh\n" + body, { mode: 0o700 });
  return installation(engine, home)!;
}

NodeTest.test(
  "Codex exposes only listed models and no identity, keys or hidden models",
  async () => {
    await inScratch(async (home) => {
      const cli = fake(
        home,
        "codex",
        `
      if [ "$1" = login ]; then echo 'Logged in using ChatGPT' >&2; exit 0; fi
      echo '{"models":[{"slug":"chat","display_name":"Chat","visibility":"list"},{"slug":"special","display_name":"Hidden","visibility":"hide"},{"slug":"--flag","display_name":"Flag","visibility":"list"}]}'
    `,
      );
      NodeAssert.deepEqual(await account("codex", cli), {
        engine: "codex",
        state: "signedIn",
        models: [{ id: "chat", name: "Chat" }],
      });
      NodeAssert.equal("OPENAI_API_KEY" in cli.env, false);
      NodeAssert.equal("ANTHROPIC_API_KEY" in cli.env, false);
      for (const [out, state] of [
        ["Not logged in", "signedOut"],
        ["Logged in using API key", "other"],
        ["unknown", "unknown"],
      ]) {
        const result = await account("codex", fake(home, "codex", "echo '" + out + "'"));
        NodeAssert.equal(result.state, state);
        NodeAssert.deepEqual(result.models, []);
      }
    });
  },
);

NodeTest.test(
  "Claude accepts only its own signed-in account and drops profile details",
  async () => {
    await inScratch(async (home) => {
      const check = async (authMethod: string, loggedIn = true) =>
        account(
          "claude",
          fake(
            home,
            "claude",
            "echo '" +
              JSON.stringify({
                loggedIn,
                authMethod,
                email: "PRIVATE",
                apiProvider: "firstParty",
              }) +
              "'",
          ),
        );
      const valid = await check("claude.ai");
      NodeAssert.equal(valid.state, "signedIn");
      NodeAssert.doesNotMatch(JSON.stringify(valid), /PRIVATE/);
      NodeAssert.equal((await check("none", false)).state, "signedOut");
      NodeAssert.equal((await check("api_key")).state, "other");
      NodeAssert.equal((await check("third_party")).state, "other");
    });
  },
);
