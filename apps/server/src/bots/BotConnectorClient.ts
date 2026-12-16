import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { BotError, BotTool, type BotConnectorTest, type BotConnection } from "@t3tools/contracts";
import type { SecretResolver } from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Schema from "effect/Schema";

const failure = (code: BotError["code"], message: string) => new BotError({ code, message });
const credentialsRequired = () =>
  failure("sign_in", "Sign in on this host or check the connector’s secret references.");
const isBotError = Schema.is(BotError);
const connectionError = (error: unknown) => {
  if (isBotError(error)) return error;
  if (
    error instanceof Error &&
    (error.name === "UnauthorizedError" ||
      ("code" in error && (error.code === 401 || error.code === 403)) ||
      /\b(unauthorized|forbidden|authentication required|sign in required)\b/i.test(error.message))
  )
    return credentialsRequired();
  return failure(
    "offline",
    "Could not reach the MCP server. Check the command or endpoint on this host.",
  );
};

function validateConnection({ connection, allowCommand }: BotConnectorTest) {
  if (connection.type === "stdio") {
    if (!allowCommand)
      return failure("denied", "Confirm that you trust this command before running it.");
    if (
      connection.args.some((arg) =>
        /^(?:--?(?:token|api[-_]?key|password|secret|authorization)\b|(?:authorization|cookie):|bearer\s)/i.test(
          arg,
        ),
      )
    ) {
      return failure(
        "invalid",
        "Pass credentials through secret references instead of command arguments.",
      );
    }
  } else {
    const url = URL.parse(connection.url);
    if (
      !url ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      (url.protocol !== "https:" &&
        !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
    ) {
      return failure(
        "invalid",
        "Use an HTTPS endpoint without credentials, query or fragment. Localhost also supports HTTP.",
      );
    }
  }
  const used = new Set<string>();
  for (const slot of connection.secrets) {
    const name = slot.name.toLowerCase();
    if (
      used.has(name) ||
      (connection.type === "http" &&
        /^(host|content-length|transfer-encoding|connection|origin|accept|mcp-session-id|content-type)$/.test(
          name,
        ))
    ) {
      return failure("invalid", "Use unique secret names and leave transport headers to Loopy.");
    }
    used.add(name);
  }
  return undefined;
}

const open = async (
  connection: BotConnection,
  entries: Record<string, string>,
  directory: string,
  request: typeof globalThis.fetch,
) => {
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const client = new Client({ name: "loopy", version: "1.0.0" }, { capabilities: {} });
  if (connection.type === "stdio") {
    const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js");
    return {
      client,
      transport: new StdioClientTransport({
        command: connection.command,
        args: [...connection.args],
        env: entries,
        cwd: directory,
        stderr: "ignore",
        maxBufferSize: 4 * 1024 * 1024,
      }),
    };
  }
  const { StreamableHTTPClientTransport } =
    await import("@modelcontextprotocol/sdk/client/streamableHttp.js");
  return {
    client,
    transport: new StreamableHTTPClientTransport(new URL(connection.url), {
      requestInit: { headers: entries, redirect: "error" },
      fetch: (url, init) =>
        request(url, {
          ...init,
          redirect: "error",
          signal: AbortSignal.any([
            ...(init?.signal ? [init.signal] : []),
            AbortSignal.timeout(45_000),
          ]),
        }),
    }),
  };
};

const asTools = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(BotTool)));
const stringify = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const redactToolOutput = (values: readonly string[]) => {
  const sensitive = [
    ...new Set(
      values.flatMap((value) => [
        value,
        JSON.stringify(value).slice(1, -1),
        encodeURIComponent(value),
      ]),
    ),
  ].sort((left, right) => right.length - left.length);
  return (output: string) => {
    for (const secret of sensitive) output = output.replaceAll(secret, "[redacted]");
    return output;
  };
};

export function makeBotConnectorClient(resolver: SecretResolver["Service"], directory: string) {
  const useConnector = Effect.fn("BotConnectorClient.connect")(function* <A>(
    input: BotConnectorTest,
    use: (client: Client, redact: (output: string) => string) => Effect.Effect<A, BotError>,
  ) {
    const invalid = validateConnection(input);
    if (invalid) return yield* invalid;
    const { connection } = input;
    const values = yield* resolver.read(
      connection.secrets.map((slot) => slot.secret),
      { fresh: true },
    );
    const entries = new Map<string, string>();
    const secrets: string[] = [];
    for (const [index, slot] of connection.secrets.entries()) {
      const value = values[index];
      if (
        !value?.trim() ||
        value.includes("\0") ||
        (connection.type === "http" && /[\r\n]/.test(value))
      ) {
        return yield* credentialsRequired();
      }
      secrets.push(value);
      entries.set(slot.name, slot.bearer ? "Bearer " + value : value);
    }
    const request = yield* FetchHttpClient.Fetch;
    return yield* Effect.acquireUseRelease(
      Effect.tryPromise({
        try: () => open(connection, Object.fromEntries(entries), directory, request),
        catch: connectionError,
      }),
      ({ client, transport }) =>
        Effect.gen(function* () {
          yield* Effect.tryPromise({
            try: (signal) => client.connect(transport, { timeout: 15_000, signal }),
            catch: connectionError,
          });
          return yield* use(client, redactToolOutput(secrets));
        }),
      ({ client, transport }) =>
        Effect.promise(async () => {
          if ("terminateSession" in transport && transport.sessionId) {
            await transport.terminateSession().catch(() => undefined);
          }
          await client.close().catch(() => undefined);
        }),
    );
  });

  const discover = Effect.fn("BotConnectorClient.discover")((input: BotConnectorTest) =>
    useConnector(input, (client, redact) =>
      Effect.tryPromise({
        try: async (signal) => {
          const tools: BotTool[] = [];
          let cursor: string | undefined;
          let pages = 0;
          const names = new Set<string>();
          do {
            const page = await client.listTools(cursor ? { cursor } : {}, {
              timeout: 15_000,
              signal,
            });
            if (++pages > 16 || tools.length + page.tools.length > 256) {
              throw failure(
                "invalid",
                "This connector exposes too many tools. Limit its tools to 256.",
              );
            }
            const group = asTools(
              stringify(
                page.tools.map(({ name, description, inputSchema }) => ({
                  name: redact(name),
                  description: redact(description ?? "").slice(0, 512),
                  inputSchema: JSON.parse(redact(stringify(inputSchema))) as unknown,
                })),
              ),
            );
            for (const tool of group) {
              if (names.has(tool.name))
                throw failure("invalid", "This connector returned duplicate tool names.");
              names.add(tool.name);
              tools.push(tool);
            }
            if (stringify(tools).length > 512_000)
              throw failure("invalid", "This connector’s tool definitions are too large.");
            cursor = page.nextCursor;
          } while (cursor);
          return tools;
        },
        catch: connectionError,
      }),
    ),
  );

  const call = Effect.fn("BotConnectorClient.call")(
    (input: {
      readonly connection: BotConnection;
      readonly tool: string;
      readonly args: Record<string, unknown>;
      readonly checkGrant: Effect.Effect<void, BotError>;
    }) =>
      useConnector({ connection: input.connection, allowCommand: true }, (client, redact) =>
        input.checkGrant.pipe(
          Effect.andThen(
            Effect.tryPromise({
              try: async (signal) => {
                const result = await client.callTool(
                  { name: input.tool, arguments: input.args },
                  undefined,
                  { timeout: 40_000, signal },
                );
                if (result.isError) {
                  if (
                    /\b(401|403|unauthorized|forbidden|sign in|authentication required)\b/i.test(
                      stringify(result.content),
                    )
                  )
                    throw credentialsRequired();
                  throw failure("offline", "The MCP server could not complete this tool call.");
                }
                const text = Array.isArray(result.content)
                  ? result.content
                      .flatMap((item) =>
                        item.type === "text" && typeof item.text === "string" ? [item.text] : [],
                      )
                      .join("\n")
                  : "";
                const safe = redact(text || stringify(result.structuredContent ?? {}));
                return safe.length > 48_000 ? safe.slice(0, 48_000) + "\n[Result truncated]" : safe;
              },
              catch: connectionError,
            }),
          ),
        ),
      ),
  );
  return { discover, call };
}
