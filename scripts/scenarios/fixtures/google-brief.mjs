#!/usr/bin/env node
import * as NodeFS from "node:fs";
import * as NodeReadline from "node:readline";
import * as NodePath from "node:path";

const log = (name) =>
  NodeFS.appendFileSync(NodePath.join(import.meta.dirname, "reads.txt"), name + "\n");
if (process.argv.includes("--version")) {
  process.stdout.write("codex-cli 0.150.0\n");
  process.exit(0);
}
if (!process.argv.includes("app-server")) process.exit(1);

const cwd = process.cwd();
const profile = NodeFS.existsSync(NodePath.join(import.meta.dirname, "switched"))
  ? { id: "new", email: "someone.else@example.invalid" }
  : { id: "fixture", email: "alex@example.invalid" };
const received = Math.floor(NodeFS.statSync(import.meta.filename).mtimeMs - 120_000);
const tool = (name) => [
  name,
  {
    name,
    inputSchema: {},
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
];
const tools = Object.fromEntries(
  [
    "gmail.get_profile",
    "gmail.search_emails",
    "google_calendar.get_profile",
    "google_calendar.search_events",
    "gmail.send_email",
  ].map(tool),
);

function read({ tool, arguments: args }) {
  log(tool);
  if (tool.endsWith(".get_profile")) return profile;
  if (tool === "gmail.search_emails" && args.label_ids.join() === "INBOX") {
    const after = Number(/after:(\d+)/.exec(args.query)?.[1] ?? 0);
    return {
      emails:
        after * 1000 >= received
          ? []
          : [
              {
                id: "m1",
                thread_id: "t1",
                from_: "Ari",
                subject: "Receipt question",
                snippet: "Can you check the new receipt wording?",
                labels: ["INBOX"],
                email_ts: new Date(received).toISOString(),
              },
            ],
    };
  }
  if (tool === "google_calendar.search_events" && args.calendar_id === "primary") {
    // The brief excludes finished events, even in an evening scenario run.
    const start = new Date(Date.parse(args.time_max) - 3_600_000).toISOString();
    return { events: [{ id: "e1", summary: "Shipping review", start, end: args.time_max }] };
  }
  throw new Error("Unexpected app call");
}

function respond(method, params) {
  switch (method) {
    case "initialize":
      return { userAgent: "codex/1", codexHome: cwd, platformFamily: "unix", platformOs: "macos" };
    case "config/read":
      return { config: {}, origins: {} };
    case "thread/start":
      if (!params.ephemeral || params.sandbox !== "read-only")
        throw new Error("Expected a private read");
      return {
        approvalPolicy: "on-request",
        approvalsReviewer: "user",
        cwd,
        model: "m",
        modelProvider: "openai",
        sandbox: { type: "readOnly" },
        thread: {
          id: "reader",
          projectId: null,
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
    case "mcpServerStatus/list":
      return {
        data: [
          { name: "codex_apps", authStatus: "oAuth", tools, resources: [], resourceTemplates: [] },
        ],
      };
    case "mcpServer/tool/call":
      return { content: [], structuredContent: read(params) };
    case "turn/start":
      log(method);
      break;
  }
}

NodeReadline.createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  const result = respond(method, params);
  const response = result
    ? { id, result }
    : { id, error: { code: -32601, message: "Unavailable in fixture" } };
  process.stdout.write(JSON.stringify(response) + "\n");
});
