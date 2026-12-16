// @effect-diagnostics nodeBuiltinImport:off - HTTP fixture checks the actual SDK transport and session cleanup.
import * as NodeHttp from "node:http";
import { assert, it } from "@effect/vitest";
import { BotError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { makeBotConnectorClient } from "./BotConnectorClient.ts";
import { testCredential, testResolver, jiraConnection, httpConnection } from "./fixture.ts";

const client = makeBotConnectorClient(testResolver(testCredential), import.meta.dirname);

it.live(
  "requires approval before spawning, lists authenticated tools and redacts reflected secrets",
  () =>
    Effect.gen(function* () {
      const denied = yield* client
        .discover({ connection: jiraConnection, allowCommand: false })
        .pipe(Effect.flip);
      assert.strictEqual(denied.code, "denied");
      const tools = yield* client.discover({ connection: jiraConnection, allowCommand: true });
      assert.deepEqual(
        tools.map((tool) => tool.name),
        ["search", "read", "update"],
      );
      assert.strictEqual(tools[1]?.description, "Jira read [redacted]");
      const args = { connection: jiraConnection, tool: "read", args: { key: "APP-42" } };
      const result = yield* client.call({ ...args, checkGrant: Effect.void });
      assert.strictEqual(result, "read APP-42 In review [redacted]");
      const revoked = yield* client
        .call({
          ...args,
          checkGrant: Effect.fail(new BotError({ code: "denied", message: "Revoked" })),
        })
        .pipe(Effect.flip);
      assert.strictEqual(revoked.code, "denied");
      const expired = makeBotConnectorClient(testResolver("expired"), import.meta.dirname);
      const rejected = yield* expired.call({ ...args, checkGrant: Effect.void }).pipe(Effect.flip);
      assert.strictEqual(rejected.code, "sign_in");
    }),
);

it.live(
  "rejects unsafe URLs, missing secret references and command-line credentials before connecting",
  () =>
    Effect.gen(function* () {
      for (const url of [
        "http://example.org/mcp",
        "https://name:pw@example.org",
        "https://example.org/mcp?token=value",
        "file:///tmp",
      ]) {
        const error = yield* client
          .discover({ connection: httpConnection(url), allowCommand: false })
          .pipe(Effect.flip);
        assert.strictEqual(error.code, "invalid");
      }
      const missing = makeBotConnectorClient(testResolver(undefined), import.meta.dirname);
      const failure = yield* missing
        .discover({ connection: jiraConnection, allowCommand: true })
        .pipe(Effect.flip);
      assert.strictEqual(failure.code, "sign_in");
      const rejected = yield* client
        .discover({
          connection: { type: "stdio", command: "jira", args: ["--token", "value"], secrets: [] },
          allowCommand: true,
        })
        .pipe(Effect.flip);
      assert.strictEqual(rejected.code, "invalid");
    }),
);

it.live(
  "uses Streamable HTTP with the host credential, closes the session and sanitizes sign-in failures",
  () =>
    Effect.gen(function* () {
      let closed = 0;
      const server = NodeHttp.createServer((request, response) => {
        if (request.headers.authorization !== "Bearer " + testCredential) {
          response.writeHead(401).end("Invalid credential " + testCredential);
          return;
        }
        if (request.method === "DELETE") {
          closed++;
          response.writeHead(204).end();
          return;
        }
        if (request.method !== "POST") {
          response.writeHead(405).end();
          return;
        }
        let body = "";
        request.setEncoding("utf8").on("data", (data) => {
          body += data;
        });
        request.on("end", () => {
          const { method, id, params } = JSON.parse(body);
          if (id === undefined) {
            response.writeHead(202).end();
            return;
          }
          const result =
            method === "initialize"
              ? {
                  protocolVersion: params.protocolVersion,
                  serverInfo: { name: "jira", version: "1" },
                  capabilities: { tools: {} },
                }
              : method === "tools/list"
                ? {
                    tools: [
                      {
                        name: "search",
                        description: "x".repeat(505) + testCredential,
                        inputSchema: { type: "object", description: testCredential },
                      },
                    ],
                  }
                : { content: [{ type: "text", text: "Results for " + params.arguments.key }] };
          response.writeHead(200, { "Content-Type": "application/json", "mcp-session-id": "test" });
          response.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
        });
      });
      yield* Effect.promise(
        () => new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve)),
      );
      yield* Effect.addFinalizer(() =>
        Effect.promise(
          () =>
            new Promise<void>((resolve) => {
              server.closeAllConnections();
              server.close(() => resolve());
            }),
        ),
      );
      const address = server.address();
      if (!address || typeof address === "string") return assert.fail("Missing HTTP fixture");
      const connection = httpConnection("http://127.0.0.1:" + address.port + "/mcp");
      const tools = yield* client.discover({ connection, allowCommand: false });
      assert.strictEqual(tools[0]?.name, "search");
      assert.strictEqual(tools[0]?.description, "x".repeat(505) + "[redact");
      assert.strictEqual(tools[0]?.inputSchema.description, "[redacted]");
      const result = yield* client.call({
        connection,
        tool: "search",
        args: { key: "APP-42" },
        checkGrant: Effect.void,
      });
      assert.strictEqual(result, "Results for APP-42");
      assert.strictEqual(closed, 2);
      const expired = makeBotConnectorClient(testResolver("expired"), import.meta.dirname);
      const failure = yield* expired
        .discover({ connection, allowCommand: false })
        .pipe(Effect.flip);
      assert.strictEqual(failure.code, "sign_in");
      assert.isFalse(failure.message.includes(testCredential));
    }).pipe(Effect.scoped),
);
