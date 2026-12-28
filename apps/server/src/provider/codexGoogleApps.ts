import type { GoogleAppIssue, GoogleAppReader } from "@t3tools/provider-core/server/driver";
import type { CodexAppServerClient } from "effect-codex-app-server/client";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const SERVER = "codex_apps";
const OPEN_TIMEOUT = "45 seconds";
const CALL_TIMEOUT = "30 seconds";
// The account's connected apps can also send mail and edit events. Nothing else is callable here.
const READS: ReadonlySet<string> = new Set([
  "gmail.get_profile",
  "gmail.search_emails",
  "google_calendar.get_profile",
  "google_calendar.search_events",
]);
const ReadOnly = Schema.Struct({
  readOnlyHint: Schema.Literal(true),
  destructiveHint: Schema.Literal(false),
});
const isReadOnly = Schema.is(ReadOnly);
const decodeText = Schema.decodeUnknownOption(Schema.Struct({ text: Schema.String }));
const asRecord = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown));

// A failed call can quote private mail. Only this category leaves the function.
function issueOf(content: readonly unknown[]): GoogleAppIssue {
  const text = content
    .flatMap((part) => Option.toArray(decodeText(part)).map((item) => item.text))
    .join(" ");
  if (/\b429\b|rate.?limit|quota|too many requests/i.test(text)) return "limited";
  if (/\b40[13]\b|unauthori[sz]ed|forbidden|permission|re-?auth|expired|not connected/i.test(text))
    return "denied";
  return "offline";
}

/** Opens Google reads on a throwaway Codex thread. It never starts a turn. */
export const openCodexGoogleApps = Effect.fn("openCodexGoogleApps")(function* (
  client: CodexAppServerClient["Service"],
  cwd: string,
): Effect.fn.Return<GoogleAppReader, GoogleAppIssue> {
  const tools = yield* Effect.gen(function* () {
    const { config } = yield* client.request("config/read", { includeLayers: false });
    // A new thread otherwise starts every MCP server in the user's own config.
    const unrelated = Object.keys(Option.getOrElse(asRecord(config.mcp_servers), () => ({})));
    const { thread } = yield* client.request("thread/start", {
      cwd,
      ephemeral: true,
      sandbox: "read-only",
      approvalPolicy: "on-request",
      ...(unrelated.length
        ? {
            config: {
              mcp_servers: Object.fromEntries(unrelated.map((name) => [name, { enabled: false }])),
            },
          }
        : {}),
    });
    const status = yield* client.request("mcpServerStatus/list", {
      threadId: thread.id,
      serverName: SERVER,
      detail: "toolsAndAuthOnly",
    });
    const server = status.data.find((entry) => entry.name === SERVER);
    return { threadId: thread.id, available: server?.tools ?? {} };
  }).pipe(
    Effect.timeout(OPEN_TIMEOUT),
    Effect.mapError(() => "offline" as const),
  );
  return Effect.fn("CodexGoogleApps.read")(function* (tool, input) {
    if (!READS.has(tool) || !isReadOnly(tools.available[tool]?.annotations))
      return yield* Effect.fail("denied" as const);
    const reply = yield* client
      .request("mcpServer/tool/call", {
        server: SERVER,
        threadId: tools.threadId,
        tool,
        arguments: input,
      })
      .pipe(
        Effect.timeout(CALL_TIMEOUT),
        Effect.mapError(() => "offline" as const),
      );
    if (reply.isError) return yield* Effect.fail(issueOf(reply.content));
    return reply.structuredContent;
  });
});
