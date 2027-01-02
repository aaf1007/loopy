import * as NodeCrypto from "node:crypto";
import * as NodeEvents from "node:events";
import * as NodeHttp from "node:http";
import {
  discoverOAuthServerInfo,
  exchangeAuthorization,
  registerClient,
  startAuthorization,
} from "@modelcontextprotocol/sdk/client/auth.js";
import { z } from "zod";
import { Offline, Problem } from "../problem.ts";

const Host = z.object({
  environmentId: z.string().min(1),
  label: z.string(),
  serverVersion: z.string(),
});
export type Host = z.infer<typeof Host>;
export const Grant = Host.extend({
  endpoint: z.string(),
  token: z.string().min(1),
  expiresAt: z.number(),
  canWrite: z.boolean(),
  id: z.string(),
});
export type Grant = z.infer<typeof Grant>;

export function mcpAddress(raw: string): URL {
  const url = URL.parse(raw.trim());
  if (
    !url ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !["/", "/mcp", "/mcp/"].includes(url.pathname) ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)))
  ) {
    throw new Problem(
      "Use T3’s MCP URL with HTTPS or a local address like http://localhost:3773/mcp.",
    );
  }
  return new URL("/mcp", url.origin);
}

function endpointFetch(endpoint: URL, signal?: AbortSignal) {
  return async (input: string | URL, init?: RequestInit) => {
    const url = new URL(input);
    if (url.origin !== endpoint.origin || url.username || url.password) {
      throw new Problem("T3 sign-in must stay on the host you chose.");
    }
    const signals = [AbortSignal.timeout(12_000)];
    if (init?.signal) signals.push(init.signal);
    if (signal) signals.push(signal);
    try {
      return await fetch(url, { ...init, redirect: "error", signal: AbortSignal.any(signals) });
    } catch {
      throw new Offline();
    }
  };
}

async function describe(endpoint: URL, signal?: AbortSignal): Promise<Host> {
  const response = await endpointFetch(
    endpoint,
    signal,
  )(new URL("/.well-known/t3/environment", endpoint));
  const host = Host.safeParse(response.ok ? await response.json().catch(() => null) : null);
  if (!host.success)
    throw new Problem("This address didn’t return a T3 environment. Copy the MCP URL from T3.");
  return host.data;
}

export async function verifyHost(grant: Pick<Grant, "endpoint" | "environmentId">): Promise<Host> {
  const host = await describe(mcpAddress(grant.endpoint));
  if (host.environmentId !== grant.environmentId) {
    throw new Problem(
      "This address belongs to a different T3 environment. Disconnect before switching.",
    );
  }
  return host;
}

async function receiveCode(
  endpoint: URL,
  signal: AbortSignal,
  open: (url: string) => Promise<void>,
) {
  const state = NodeCrypto.randomUUID();
  const server = NodeHttp.createServer({ maxHeaderSize: 16_384, requestTimeout: 5000 });
  server.listen(0, "127.0.0.1");
  try {
    await NodeEvents.EventEmitter.once(server, "listening", { signal });
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Problem("Couldn’t open the local sign-in callback.");
    const redirectUrl = new URL("http://127.0.0.1:" + address.port + "/return");
    const fetchFn = endpointFetch(endpoint, signal);
    const info = await discoverOAuthServerInfo(endpoint, { fetchFn });
    const metadata = info.authorizationServerMetadata;
    if (
      metadata?.issuer !== endpoint.origin ||
      metadata.authorization_endpoint !== endpoint.origin + "/oauth/mcp/authorize" ||
      metadata.token_endpoint !== endpoint.origin + "/oauth/mcp/token" ||
      metadata.registration_endpoint !== endpoint.origin + "/oauth/mcp/register"
    ) {
      throw new Problem(
        "This T3 host didn’t advertise compatible sign-in. Check its MCP URL and version.",
      );
    }
    const clientInformation = await registerClient(endpoint.origin, {
      metadata,
      fetchFn,
      clientMetadata: {
        client_name: "Loopy Bots",
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code"],
        response_types: ["code"],
        redirect_uris: [redirectUrl.href],
      },
    });
    const { authorizationUrl, codeVerifier } = await startAuthorization(endpoint.origin, {
      metadata,
      clientInformation,
      state,
      redirectUrl,
      resource: endpoint,
    });
    const answer = new Promise<string>((resolve, reject) => {
      signal.throwIfAborted();
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      server.on("request", (request, response) => {
        response.setHeader("Content-Type", "text/plain; charset=utf-8");
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("Content-Security-Policy", "default-src 'none'");
        response.setHeader("Connection", "close");
        const url = URL.parse(request.url ?? "", redirectUrl);
        const code = url?.searchParams.get("code");
        if (
          request.method !== "GET" ||
          request.headers.host !== redirectUrl.host ||
          url?.origin !== redirectUrl.origin ||
          url.pathname !== redirectUrl.pathname ||
          url.searchParams.get("state") !== state ||
          url.searchParams.get("iss") !== endpoint.origin
        ) {
          response.writeHead(400).end("Invalid sign-in callback.");
          return;
        }
        if (!code || url.searchParams.has("error")) {
          response.end("Access was declined. You can close this window.");
          reject(new Problem("T3 sign-in was cancelled."));
          return;
        }
        response.end("Return to Loopy Bots to finish connecting. You can close this window.");
        resolve(code);
      });
    });
    const [authorizationCode] = await Promise.all([answer, open(authorizationUrl.href)]);
    return {
      metadata,
      clientInformation,
      redirectUri: redirectUrl,
      authorizationCode,
      codeVerifier,
      fetchFn,
    };
  } finally {
    server.close();
    server.closeIdleConnections();
  }
}

export async function authorize(
  raw: string,
  open: (url: string) => Promise<void>,
  abort: AbortSignal,
): Promise<Grant> {
  const endpoint = mcpAddress(raw);
  const signal = AbortSignal.any([abort, AbortSignal.timeout(300_000)]);
  try {
    const host = await describe(endpoint, signal);
    const exchange = await receiveCode(endpoint, signal, open);
    await verifyHost({ endpoint: endpoint.href, environmentId: host.environmentId });
    signal.throwIfAborted();
    const tokens = await exchangeAuthorization(endpoint.origin, {
      ...exchange,
      resource: endpoint,
    });
    return {
      ...host,
      endpoint: endpoint.href,
      id: NodeCrypto.randomUUID(),
      token: tokens.access_token,
      expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000,
      canWrite: tokens.scope?.split(/\s+/).includes("orchestration:operate") ?? false,
    };
  } catch (error) {
    if (abort.aborted) throw new Problem("T3 sign-in was cancelled.");
    if (signal.aborted)
      throw new Problem("Sign-in timed out. Start a new connection to try again.");
    if (error instanceof Problem) throw error;
    throw new Problem("T3 sign-in failed. Check your host and approve access in the browser.");
  }
}

export async function revoke(grant: Grant): Promise<void> {
  if (grant.expiresAt <= Date.now()) return;
  const endpoint = mcpAddress(grant.endpoint);
  await verifyHost(grant);
  const response = await endpointFetch(endpoint)(new URL("/oauth/mcp/revoke", endpoint), {
    method: "POST",
    body: new URLSearchParams({ token: grant.token, token_type_hint: "access_token" }),
  });
  if (!response.ok) throw new Problem("Revoke Loopy Bots in T3’s Sharing & access settings.");
}
