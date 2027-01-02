import * as NodeAssert from "node:assert/strict";
import * as NodeHttp from "node:http";
import * as NodeEvents from "node:events";
import * as NodeTest from "node:test";
import { authorize, mcpAddress, verifyHost } from "../src/t3/auth.ts";

NodeTest.test("only accepts an MCP endpoint on HTTPS or local loopback", () => {
  for (const [input, expected] of [
    ["https://desk.example/mcp/", "https://desk.example/mcp"],
    [" http://localhost:3773 ", "http://localhost:3773/mcp"],
    ["http://127.0.0.1:4111/mcp", "http://127.0.0.1:4111/mcp"],
    ["http://[::1]:3773", "http://[::1]:3773/mcp"],
  ] as const)
    NodeAssert.equal(mcpAddress(input).href, expected);
  for (const input of [
    "http://desk.example/mcp",
    "http://localhost.example.com",
    "file:///mcp",
    "https://agent:secret@desk.example",
    "https://example.com/pair#token=private",
    "https://example.com/mcp?access_token=private",
    "http://localhost:3773/ws",
  ])
    NodeAssert.throws(() => mcpAddress(input), /MCP URL/);
});

async function withIssuer(run: (origin: string, grants: string[]) => Promise<void>) {
  const grants: string[] = [];
  let origin: string;
  const server = NodeHttp.createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    const send = (data: unknown) => res.end(JSON.stringify(data));
    switch (req.url) {
      case "/.well-known/t3/environment":
        return send({ environmentId: "test", label: "Studio", serverVersion: "0.1.18" });
      case "/.well-known/oauth-protected-resource/mcp":
        return send({ resource: origin + "/mcp", authorization_servers: [origin] });
      case "/.well-known/oauth-authorization-server":
        return send({
          issuer: origin,
          authorization_endpoint: origin + "/oauth/mcp/authorize",
          registration_endpoint: origin + "/oauth/mcp/register",
          token_endpoint: origin + "/oauth/mcp/token",
          grant_types_supported: ["authorization_code"],
          response_types_supported: ["code"],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["none"],
          authorization_response_iss_parameter_supported: true,
        });
      case "/oauth/mcp/register": {
        let body = "";
        req.on("data", (chunk) => (body += chunk));
        req.on("end", () => {
          res.statusCode = 201;
          send({ ...JSON.parse(body), client_id: "test-client" });
        });
        return;
      }
      case "/oauth/mcp/token": {
        let body = "";
        req.on("data", (chunk) => (body += chunk));
        req.on("end", () => {
          grants.push(body);
          send({
            access_token: "fixture-only",
            token_type: "Bearer",
            expires_in: 600,
            scope: "orchestration:read",
          });
        });
        return;
      }
      default:
        res.writeHead(404).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await NodeEvents.EventEmitter.once(server, "listening");
  const address = server.address();
  NodeAssert.ok(address && typeof address === "object");
  origin = "http://127.0.0.1:" + address.port;
  try {
    await run(origin, grants);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

NodeTest.test("binds the OAuth callback to state and issuer before exchanging the code", () =>
  withIssuer(async (origin, grants) => {
    const grant = await authorize(
      origin + "/mcp",
      async (url) => {
        const auth = new URL(url);
        NodeAssert.equal(auth.origin, origin);
        NodeAssert.equal(auth.searchParams.get("code_challenge_method"), "S256");
        const cb = new URL(auth.searchParams.get("redirect_uri")!);
        cb.searchParams.set("code", "ok");
        cb.searchParams.set("iss", origin);
        cb.searchParams.set("state", "other");
        NodeAssert.equal((await fetch(cb)).status, 400);
        cb.searchParams.set("state", auth.searchParams.get("state")!);
        cb.searchParams.set("iss", "https://wrong.example");
        NodeAssert.equal((await fetch(cb)).status, 400);
        NodeAssert.equal(grants.length, 0);
        cb.searchParams.set("iss", origin);
        NodeAssert.equal((await fetch(cb)).status, 200);
      },
      new AbortController().signal,
    );
    NodeAssert.equal(grant.environmentId, "test");
    NodeAssert.equal(grant.canWrite, false);
    NodeAssert.equal(grants.length, 1);
    NodeAssert.ok(new URLSearchParams(grants[0]).get("code_verifier"));
  }),
);

NodeTest.test("an abort closes the loopback listener and never exchanges a token", () =>
  withIssuer(async (origin, grants) => {
    const controller = new AbortController();
    let redirect: string | null = null;
    await NodeAssert.rejects(
      authorize(
        origin,
        async (url) => {
          redirect = new URL(url).searchParams.get("redirect_uri");
          controller.abort();
        },
        controller.signal,
      ),
    );
    NodeAssert.ok(redirect);
    await NodeAssert.rejects(fetch(redirect));
    NodeAssert.deepEqual(grants, []);
  }),
);

NodeTest.test("a reused local port must match the saved environment before bearer auth", () =>
  withIssuer(async (origin) => {
    await NodeAssert.rejects(
      verifyHost({ endpoint: origin + "/mcp", environmentId: "previous" }),
      /different T3/,
    );
  }),
);
