import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodeTest from "node:test";
import { inScratch, installation } from "../src/accounts.ts";
import { reply } from "../src/subscription.ts";

const choice = { engine: "claude", model: "haiku", shareNotes: false } as const;
const auth = `if echo "$*" | grep -q 'auth status'; then
 echo '{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty"}'; exit
fi`;
const partial = `echo '{"type":"stream_event","event":{"delta":{"type":"text_delta","text":"Hello"}}}'`;

function fake(home: string, body: string) {
  NodeFS.mkdirSync(home + "/.local/bin", { recursive: true });
  NodeFS.writeFileSync(home + "/.local/bin/claude", "#!/bin/sh\n" + body, { mode: 0o700 });
  return installation("claude", home)!;
}

NodeTest.test(
  "Claude receives the prompt only on stdin, shows text deltas and requires final success",
  async () => {
    await inScratch(async (home) => {
      const cli = fake(
        home,
        auth +
          `
    case "$*" in *PRIVATE*) exit 1;; esac
    test "$(cat)" = "PRIVATE" || exit 1
    echo '{"type":"stream_event","event":{"delta":{"type":"thinking_delta","thinking":"secret"}}}'
    ${partial}
    echo '{"type":"stream_event","event":{"delta":{"stop_reason":"end_turn"}}}'
    echo '{"type":"result","subtype":"success","is_error":false,"result":"Hello, world"}'`,
      );
      const parts: string[] = [];
      NodeAssert.equal(
        await reply(choice, "PRIVATE", new AbortController().signal, (t) => parts.push(t), cli),
        "Hello, world",
      );
      NodeAssert.deepEqual(parts, ["Hello"]);
    });
  },
);

NodeTest.test(
  "rejects API auth, partial output, plan refusal and malformed CLI responses safely",
  async () => {
    await inScratch(async (home) => {
      for (const [body, expected] of [
        ['echo \'{"loggedIn":true,"authMethod":"api_key"}\'', /billing method/],
        [auth + "\n" + partial, /couldn’t finish/],
        [
          auth +
            '\necho \'{"type":"result","is_error":true,"subtype":"success","result":"oauth_org_not_allowed PRIVATE"}\'\nexit 1',
          /declined/,
        ],
        [auth + "\necho 'SECRET' >&2; echo 'invalid'", /couldn’t finish/],
      ] as const) {
        await NodeAssert.rejects(
          reply(choice, "", new AbortController().signal, () => {}, fake(home, body)),
          (error: Error) => {
            NodeAssert.match(error.message, expected);
            NodeAssert.doesNotMatch(error.message, /PRIVATE|SECRET/);
            return true;
          },
        );
      }
    });
  },
);

NodeTest.test(
  "stopping a streaming reply ends the process without accepting partial text",
  async () => {
    await inScratch(async (home) => {
      const cli = fake(home, auth + "\n" + partial + "\nexec sleep 60");
      const cancel = new AbortController();
      await NodeAssert.rejects(
        reply(choice, "", cancel.signal, () => cancel.abort(), cli),
        /stopped/,
      );
    });
  },
);
