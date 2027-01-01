import { GmailMessage } from "@t3tools/contracts";
import type {
  GoogleAppConnection,
  GoogleAppIssue,
  GoogleAppReader,
} from "@t3tools/provider-core/server/driver";
import type { CodexAppServerClient } from "effect-codex-app-server/client";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const SERVER = "codex_apps";
const OPEN_TIMEOUT = "45 seconds";
const CALL_TIMEOUT = "30 seconds";
// Briefs never get a write tool, even when the account supports one.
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

const isMessage = Schema.is(GmailMessage);
const isWriter = Schema.is(
  Schema.Struct({
    annotations: Schema.Struct({ readOnlyHint: Schema.Literal(false) }),
    inputSchema: Schema.Struct({
      type: Schema.Literal("object"),
      properties: Schema.Struct({
        from_address: Schema.ObjectKeyword,
        to: Schema.ObjectKeyword,
        subject: Schema.ObjectKeyword,
        payload: Schema.ObjectKeyword,
      }),
    }),
  }),
);
const messageId = Schema.NonEmptyString.check(Schema.isTrimmed());
const receipt = Schema.Struct({
  id: messageId,
  label_ids: Schema.Array(Schema.String),
});
const sent = Schema.is(receipt);
const saved = Schema.is(Schema.Struct({ id: messageId, message: receipt }));

/** Opens connected apps on a throwaway Codex thread. It never starts a turn. */
export const openCodexGoogleApps = Effect.fn("openCodexGoogleApps")(function* (
  client: CodexAppServerClient["Service"],
  cwd: string,
): Effect.fn.Return<GoogleAppConnection, GoogleAppIssue> {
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
    const server = status.data.find(
      (entry) => entry.name === SERVER && entry.authStatus !== "notLoggedIn",
    );
    return { threadId: thread.id, available: server?.tools ?? {} };
  }).pipe(
    Effect.timeout(OPEN_TIMEOUT),
    Effect.mapError(() => "offline" as const),
  );
  const read: GoogleAppReader = Effect.fn("CodexGoogleApps.read")(function* (tool, input) {
    const listed = tools.available[tool];
    if (!READS.has(tool) || listed?.name !== tool || !isReadOnly(listed.annotations))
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
  const canUse = (name: string) => {
    const tool = tools.available[name];
    return tool?.name === name && isWriter(tool);
  };
  const available = { saveDraft: canUse("gmail.create_draft"), send: canUse("gmail.send_email") };
  if (!available.send && !available.saveDraft) return read;
  const perform = Effect.fn("CodexGoogleApps.perform")(function* (
    input: GmailMessage,
  ): Effect.fn.Return<"confirmed" | "unknown"> {
    if (!isMessage(input) || !available[input.operation]) return "unknown";
    const sending = input.operation === "send";
    const reply = yield* client
      .request("mcpServer/tool/call", {
        server: SERVER,
        threadId: tools.threadId,
        tool: sending ? "gmail.send_email" : "gmail.create_draft",
        arguments: {
          from_address: input.from,
          to: input.to,
          subject: input.subject,
          payload: { mime_type: "text/plain", charset: "utf-8", body: { content: input.text } },
        },
      })
      .pipe(Effect.timeout(CALL_TIMEOUT), Effect.option);
    if (Option.isNone(reply) || reply.value.isError) return "unknown";
    const result = reply.value.structuredContent;
    // Both Gmail operations return an id. Only the mailbox labels distinguish their receipts.
    if (sending)
      return sent(result) &&
        result.label_ids.includes("SENT") &&
        !result.label_ids.includes("DRAFT")
        ? "confirmed"
        : "unknown";
    return saved(result) &&
      result.message.label_ids.includes("DRAFT") &&
      !result.message.label_ids.includes("SENT")
      ? "confirmed"
      : "unknown";
  });
  return Object.assign(read, { mail: { available, perform } });
});
