import * as NodeReadline from "node:readline";

const tickets = [
  {
    key: "APP-42",
    title: "Keep checkout threads together in the sidebar",
    status: "In review",
    blocker: null,
  },
  {
    key: "APP-57",
    title: "Verify bot connector access",
    status: "Blocked",
    blocker: "Waiting for a test account",
  },
  {
    key: "APP-73",
    title: "Add keyboard shortcuts to knowledge base search",
    status: "Done",
    blocker: null,
  },
];

const tools = [
  {
    name: "search",
    description: "Search sample Jira tickets by key or title. An empty query returns all tickets.",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string" } },
      additionalProperties: false,
    },
  },
  {
    name: "read",
    description: "Get one sample ticket by key.",
    inputSchema: {
      type: "object",
      properties: { key: { type: "string" } },
      required: ["key"],
      additionalProperties: false,
    },
  },
  {
    name: "update",
    description: "Disabled example write action. Always refuses changes.",
    inputSchema: { type: "object", properties: { key: { type: "string" } }, required: ["key"] },
  },
];

function call(params) {
  const args = params.arguments ?? {};
  const query = String(args.query ?? "").toLowerCase();
  const matches =
    params.name === "search"
      ? tickets.filter((ticket) => (ticket.key + " " + ticket.title).toLowerCase().includes(query))
      : params.name === "read"
        ? tickets.filter((ticket) => ticket.key === args.key)
        : null;
  return {
    isError: matches === null,
    content: [
      {
        type: "text",
        text: matches ? JSON.stringify(matches) : "Read-only demo. No changes were made.",
      },
    ],
  };
}

for await (const line of NodeReadline.createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) continue;
  const result =
    method === "initialize"
      ? {
          protocolVersion: params.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: "loopy-ticket-demo", version: "1.0.0" },
        }
      : method === "tools/list"
        ? { tools }
        : method === "tools/call"
          ? call(params)
          : method === "ping"
            ? {}
            : null;
  const response =
    result === null ? { error: { code: -32601, message: "Unknown method" } } : { result };
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, ...response }) + "\n");
}
