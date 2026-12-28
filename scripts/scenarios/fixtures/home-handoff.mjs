import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeReadline from "node:readline";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

const [projectId] = process.argv.slice(2);
const cli = NodeURL.fileURLToPath(new URL("../../../apps/server/src/bin.ts", import.meta.url));
const send = (message) =>
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
const sessionId = NodeCrypto.randomUUID();

async function requestReview(index) {
  // Use the server-provided ACP session, including its Home approval boundary.
  const target = new URL(process.env.T3_ACP_MCP_ENDPOINT);
  if (target.hostname !== "127.0.0.1" && target.hostname !== "localhost")
    throw new Error("Only loopback is supported.");
  const proposal = JSON.stringify({
    title: "Check the cart labels",
    projectId,
    runtimeMode: "approval-required",
    clientRequestId: "sample-labels-" + index,
    message: "Review the cart labels for clarity.",
    modelSelection: { instanceId: "devReplay", model: "multi-turn" },
    workspaceStrategy: { type: "worktree", baseRef: "main" },
  });
  const { stdout } = await NodeUtil.promisify(NodeChildProcess.execFile)(process.execPath, [
    cli,
    "acp-mcp-call",
    "t3_thread_launch",
    proposal,
  ]);
  const result = JSON.parse(stdout);
  if (result.isError)
    return JSON.stringify(result).includes("did not approve")
      ? "Review declined."
      : "Review unavailable.";
  return "Review accepted.";
}

let request = 0;
for await (const line of NodeReadline.createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) continue;
  if (method === "initialize") {
    send({
      id,
      result: {
        protocolVersion: 1,
        agentCapabilities: {},
        agentInfo: { name: "home-fixture", version: "1.0.0" },
        authMethods: [],
      },
    });
  } else if (method === "session/new") {
    send({
      id,
      result: {
        sessionId,
        models: {
          currentModelId: "home",
          availableModels: [{ modelId: "home", name: "Home test" }],
        },
      },
    });
  } else if (method === "session/set_model") {
    send({ id, result: {} });
  } else if (method === "session/prompt") {
    const asked = params.prompt.some(
      (part) => part.type === "text" && part.text.trim() === "Ask Shop to review the cart labels.",
    );
    const text = asked
      ? await requestReview(++request).catch(() => "Could not start the test handoff.")
      : "Planning stays in Home.";
    send({
      method: "session/update",
      params: {
        sessionId,
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
      },
    });
    send({ id, result: { stopReason: "end_turn" } });
  } else {
    send({ id, error: { code: -32601, message: "Method not found" } });
  }
}
