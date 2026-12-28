import { assert, it } from "@effect/vitest";
import * as CodexClient from "effect-codex-app-server/client";
import * as CodexReplay from "effect-codex-app-server/replay";
import * as Effect from "effect/Effect";
import { openCodexGoogleApps } from "./codexGoogleApps.ts";

const cwd = "/state/connected-apps";
const readOnly = { readOnlyHint: true, destructiveHint: false };
const sent = (id: number, method: string, params: unknown) => ({
  type: "expect_outbound" as const,
  frame: { id, method, params },
});
const received = (frame: unknown) => ({ type: "emit_inbound" as const, frame });
const tool = (name: string, annotations: unknown) => ({ name, inputSchema: {}, annotations });
const call = (id: number, name: string, input = {}) =>
  sent(id, "mcpServer/tool/call", {
    server: "codex_apps",
    threadId: "reader",
    tool: name,
    arguments: input,
  });
const thread = {
  approvalPolicy: "on-request",
  approvalsReviewer: "user",
  cwd,
  model: "gpt-5",
  modelProvider: "openai",
  sandbox: { type: "readOnly" },
  thread: {
    id: "reader",
    sessionId: "reader",
    cliVersion: "1",
    createdAt: 0,
    updatedAt: 0,
    cwd,
    ephemeral: true,
    modelProvider: "openai",
    preview: "",
    source: "appServer",
    status: { type: "idle" },
    turns: [],
  },
};
const opening = (tools: Record<string, unknown>, servers: Record<string, unknown> = {}) => [
  sent(1, "config/read", { includeLayers: false }),
  received({ id: 1, result: { config: { mcp_servers: servers }, origins: {} } }),
  sent(2, "thread/start", {
    cwd,
    ephemeral: true,
    sandbox: "read-only",
    approvalPolicy: "on-request",
    ...(Object.keys(servers).length
      ? {
          config: {
            mcp_servers: Object.fromEntries(
              Object.keys(servers).map((name) => [name, { enabled: false }]),
            ),
          },
        }
      : {}),
  }),
  received({ id: 2, result: thread }),
  sent(3, "mcpServerStatus/list", {
    threadId: "reader",
    serverName: "codex_apps",
    detail: "toolsAndAuthOnly",
  }),
  received({
    id: 3,
    result: {
      data: [
        { name: "codex_apps", authStatus: "oAuth", tools, resources: [], resourceTemplates: [] },
      ],
    },
  }),
];
const replay = (entries: readonly CodexReplay.CodexAppServerReplayEntry[]) =>
  Effect.provide(
    CodexReplay.layerReplay({
      provider: "codex",
      protocol: "codex.app-server",
      version: "test",
      scenario: "google-apps",
      entries,
    }),
  );
const open = Effect.flatMap(CodexClient.CodexAppServerClient, (client) =>
  openCodexGoogleApps(client, cwd),
);

it.effect("reads on a throwaway thread with other MCP servers off and refuses approvals", () =>
  Effect.gen(function* () {
    const read = yield* open;
    assert.deepEqual(yield* read("gmail.get_profile", {}), { id: "1", email: "a@example.invalid" });
  }).pipe(
    replay([
      ...opening({ "gmail.get_profile": tool("gmail.get_profile", readOnly) }, { "my.jira": {} }),
      call(4, "gmail.get_profile"),
      received({
        id: "ask",
        method: "mcpServer/elicitation/request",
        params: {
          mode: "form",
          message: "Allow?",
          requestedSchema: { type: "object", properties: {} },
          serverName: "codex_apps",
          threadId: "reader",
        },
      }),
      {
        type: "expect_outbound",
        frame: {
          id: "ask",
          error: { code: -32601, message: "Method not found: mcpServer/elicitation/request" },
        },
      },
      received({
        id: 4,
        result: { content: [], structuredContent: { id: "1", email: "a@example.invalid" } },
      }),
    ]),
  ),
);

it.effect("never sends a call the host did not list as a read", () =>
  Effect.gen(function* () {
    const read = yield* open;
    for (const name of ["gmail.search_emails", "gmail.get_profile", "gmail.send_email"] as const)
      // @ts-expect-error A caller outside the types must be refused too.
      assert.strictEqual(yield* read(name, {}).pipe(Effect.asVoid, Effect.flip), "denied");
  }).pipe(
    replay(
      opening({
        "gmail.search_emails": tool("gmail.search_emails", { ...readOnly, destructiveHint: true }),
        "gmail.get_profile": tool("gmail.get_profile", undefined),
        "gmail.send_email": tool("gmail.send_email", readOnly),
      }),
    ),
  ),
);

it.effect.each([
  ["HTTP 429 for maya@example.invalid", "limited"],
  ["Gmail returned 401 for maya@example.invalid", "denied"],
  ["Something broke reading maya@example.invalid", "offline"],
] as const)("reduces the failure %s to a category", ([text, issue]) =>
  Effect.gen(function* () {
    const read = yield* open;
    const failure = yield* read("gmail.search_emails", {}).pipe(Effect.asVoid, Effect.flip);
    assert.strictEqual(failure, issue);
  }).pipe(
    replay([
      ...opening({ "gmail.search_emails": tool("gmail.search_emails", readOnly) }),
      call(4, "gmail.search_emails"),
      received({ id: 4, result: { isError: true, content: [{ type: "text", text }] } }),
    ]),
  ),
);
