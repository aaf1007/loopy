import { expect, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { SecretResolver } from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { HttpBody, HttpClient, HttpRouter } from "effect/http";
import * as Bots from "../bots/BotService.ts";
import { jiraConnection, testCredential, testResolver } from "../bots/fixture.ts";
import { ServerConfig } from "../config.ts";
import { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as McpHttpServer from "./McpHttpServer.ts";
import type { McpThreadInvocationScope } from "./McpInvocationContext.ts";
import { McpSessionRegistry } from "./McpSessionRegistry.ts";
import { idleThreadProjection, liveThreadShell } from "./McpToolAccess.testkit.ts";

const json = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const botLayer = Bots.layer.pipe(
  Layer.provide(Sqlite.layerMemory),
  Layer.provide(Layer.succeed(SecretResolver, testResolver(testCredential))),
  Layer.provide(ServerConfig.layerTest(import.meta.dirname, { prefix: "bot-http-" })),
  Layer.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
);

it.live(
  "gates discovery and actual MCP calls by thread, including an already-open session after revocation",
  () =>
    Effect.gen(function* () {
      const service = yield* Bots.BotService;
      const connector = yield* service.write({
        type: "connect",
        name: "Tickets",
        previous: null,
        connection: jiraConnection,
        allowCommand: true,
      });
      const profile = {
        name: "Scout",
        avatar: "Scout",
        soul: "Get my tickets.",
        modelSelection: null,
        memoryMode: "ask" as const,
        enabled: true,
        grants: [{ ...connector, tools: ["search"] }],
      };
      const created = yield* service.write({ type: "create", profile });
      const shell = liveThreadShell(ThreadId.make("bot-thread"));
      const bound = { ...shell, bot: { ...created, projectId: shell.projectId, home: false } };
      const scopeFor = (token: string): McpThreadInvocationScope => ({
        environmentId: EnvironmentId.make("environment-bots"),
        requestNamespace: token,
        thread: {
          threadId: shell.id,
          providerSessionId: token,
          providerInstanceId: ProviderInstanceId.make("codex"),
          bot: token !== "regular",
          subagent: token === "child",
        },
        client: undefined,
        capabilities: new Set(["orchestration"]),
        issuedAt: 1,
      });
      const routes = McpHttpServer.layerMcpTransport(McpHttpServer.layerBotToolkit).pipe(
        Layer.provide(ServerSettings.layerTest()),
        Layer.provide(
          Layer.mock(McpSessionRegistry)({ resolve: (token) => Effect.succeed(scopeFor(token)) }),
        ),
        Layer.provide(
          Layer.mock(ThreadManagementService)({
            getThreadShell: () => Effect.succeed(bound),
            getProjectThreadRecords: () => Effect.succeed(idleThreadProjection(bound)),
          }),
        ),
        Layer.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
      );
      yield* HttpRouter.serve(routes, { disableListenLog: true, disableLogger: true }).pipe(
        Layer.build,
      );
      const http = yield* HttpClient.HttpClient;
      const session = (token: string) =>
        Effect.gen(function* () {
          const headers = {
            accept: "application/json, text/event-stream",
            authorization: "Bearer " + token,
          };
          const start = yield* http.post("/mcp", {
            headers,
            body: HttpBody.text(
              json({
                jsonrpc: "2.0",
                id: 1,
                method: "initialize",
                params: {
                  protocolVersion: "2025-06-18",
                  capabilities: {},
                  clientInfo: { name: "test", version: "1" },
                },
              }),
              "application/json",
            ),
          });
          let id = 1;
          const request = (method: string, params: object) =>
            Effect.gen(function* () {
              const reply = yield* http.post("/mcp", {
                headers: {
                  ...headers,
                  "mcp-session-id": start.headers["mcp-session-id"]!,
                  "mcp-protocol-version": "2025-06-18",
                },
                body: HttpBody.text(
                  json({ id: ++id, method, params, jsonrpc: "2.0" }),
                  "application/json",
                ),
              });
              return json(yield* reply.json);
            });
          return {
            list: request("tools/list", {}),
            call: (name: string, args: object = {}) =>
              request("tools/call", { name, arguments: args }),
          };
        });
      const read = { connector: "Tickets", tool: "search", args: { key: "APP-42" } };
      for (const token of ["regular", "child"]) {
        const outside = yield* session(token);
        expect(yield* outside.list).not.toContain("bot_call_tool");
        expect(yield* outside.call("bot_call_tool", read)).not.toContain("In review");
      }
      const bot = yield* session("bot");
      expect(yield* bot.list).toContain("bot_call_tool");
      const tools = yield* bot.call("bot_tools");
      expect(tools).toContain("search");
      expect(tools).not.toContain("update");
      const result = yield* bot.call("bot_call_tool", read);
      expect(result).toContain("APP-42 In review");
      expect(result).not.toContain(testCredential);
      expect(yield* bot.call("bot_call_tool", { ...read, tool: "update" })).toContain("denied");
      const revoked = yield* service.write({
        type: "update",
        ...created,
        profile: { ...profile, grants: [] },
      });
      expect(yield* bot.call("bot_call_tool", read)).toContain("denied");
      expect(
        yield* bot.call("bot_suggest_memory", { scope: "project", text: "Use APP" }),
      ).toContain("pending");
      const current = yield* service.get(revoked.id);
      expect(current.notes[0]?.status).toBe("suggested");
      expect(current.notes[0]?.projectId).toBe(shell.projectId);
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(botLayer, NodeHttpServer.layerTest))),
);
