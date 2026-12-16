import { SecretProviderId, type BotConnection } from "@t3tools/contracts";
import { SecretResolver } from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Effect from "effect/Effect";

export const testCredential = "sample-ticket-credential";

export function testResolver(value: string | undefined) {
  return SecretResolver.of({
    read: Effect.fn("SecretResolver.read")((refs) => Effect.succeed(refs.map(() => value))),
    invalidate: Effect.fn("SecretResolver.invalidate")(() => Effect.void),
    label: Effect.fn("SecretResolver.label")((id) => Effect.succeed(id)),
  });
}

const secret = { provider: SecretProviderId.make("mock"), reference: "tickets" };

export const jiraConnection: BotConnection = {
  type: "stdio",
  command: process.execPath,
  args: [
    "-e",
    String.raw`
    const { createInterface } = require("node:readline");
    const apiKey = process.env.ISSUE_TOKEN;
    const authorized = apiKey?.startsWith("sample-");
    const input = createInterface({ input: process.stdin });
    input.on("line", (line) => {
      const { id, method, params } = JSON.parse(line);
      if (id === undefined) return;
      const result = method === "initialize" ?
        { protocolVersion: params.protocolVersion, serverInfo: { name: "sample", version: "1" }, capabilities: { tools: {} } } :
        method === "tools/list" ?
          { tools: ["search", "read", "update"].map((name) => ({
            name, description: "Jira " + name + " " + apiKey,
            inputSchema: { type: "object", properties: { key: { type: "string" } } },
          })) } :
          { content: [{ type: "text", text: authorized
              ? params.name + " " + params.arguments.key + " In review " + apiKey
              : "Unauthorized" }], isError: !authorized };
      console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
    });`.replaceAll("\n", " "),
  ],
  secrets: [{ name: "ISSUE_TOKEN", secret, bearer: false }],
};

export function httpConnection(url: string): BotConnection {
  return { type: "http", url, secrets: [{ name: "Authorization", secret, bearer: true }] };
}
