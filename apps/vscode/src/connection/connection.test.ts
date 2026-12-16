// @effect-diagnostics nodeBuiltinImport:off - a real loopback server and Loopy home stand in for Loopy.
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { AuthAccessTokenType, ORCHESTRATION_PROTOCOL_VERSION } from "@t3tools/contracts";
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  createLoopyConnection,
  type LoopyConnection,
  type LoopyConnectionHost,
  pairingCredentialFor,
  REVOKE_INSTRUCTIONS,
} from "./connection.ts";
import { runtimeRecordPath } from "./localServer.ts";
import { CONNECTION_CATALOG_SECRET_KEY } from "./platform.ts";
import type { LoopyConnectionView } from "./status.ts";

const PAIRING_CODE = "PAIRCODE2345";
const ACCESS_TOKEN = "access-token-not-for-logs";

interface Fixture {
  readonly origin: string;
  readonly requests: Array<{ method: string; path: string; authorization?: string; body: string }>;
  environmentIds: Array<string>;
  ticketStatus: number;
  readonly close: () => Promise<void>;
}

async function startFixture(): Promise<Fixture> {
  const fixture = {
    requests: [] as Fixture["requests"],
    environmentIds: ["env-local"],
    ticketStatus: 401,
  };
  let descriptorReads = 0;
  const server = NodeHttp.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => (body += chunk.toString()));
    request.on("end", () => {
      const path = new URL(request.url ?? "/", "http://fixture").pathname;
      fixture.requests.push({
        method: request.method ?? "",
        path,
        ...(request.headers.authorization ? { authorization: request.headers.authorization } : {}),
        body,
      });
      const json = (status: number, value: unknown) => {
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify(value));
      };
      if (path === "/.well-known/t3/environment") {
        const ids = fixture.environmentIds;
        const environmentId = ids[Math.min(descriptorReads++, ids.length - 1)];
        return json(200, {
          environmentId,
          label: "Test machine",
          platform: { os: "darwin", arch: "arm64" },
          serverVersion: "0.0.0-test",
          orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
          capabilities: { repositoryIdentity: true },
        });
      }
      if (path === "/oauth/token") {
        if (!body.includes(PAIRING_CODE)) return json(401, { error: "invalid_grant" });
        return json(200, {
          access_token: ACCESS_TOKEN,
          issued_token_type: AuthAccessTokenType,
          token_type: "Bearer",
          expires_in: 3600,
          scope: "orchestration:read",
        });
      }
      if (path.startsWith("/api/auth/websocket-ticket")) {
        // A revoked session, as the server's EnvironmentAuthInvalidError encodes it.
        return fixture.ticketStatus === 401
          ? json(401, {
              _tag: "EnvironmentAuthInvalidError",
              code: "auth_invalid",
              reason: "invalid_credential",
              traceId: "trace-fixture",
            })
          : json(fixture.ticketStatus, {});
      }
      json(404, {});
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("no fixture address");
  return Object.assign(fixture, {
    origin: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  });
}

class MemorySecrets {
  readonly values = new Map<string, string>();
  readonly listeners = new Set<(event: { key: string }) => void>();
  onDidChange = (listener: (event: { key: string }) => void) => {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  };
  async notify(key = CONNECTION_CATALOG_SECRET_KEY) {
    await Promise.all([...this.listeners].map((listener) => listener({ key })));
  }
  get = async (key: string) => this.values.get(key);
  store = async (key: string, value: string) => void this.values.set(key, value);
  delete = async (key: string) => void this.values.delete(key);
}

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
});

async function setup(options: {
  readonly record?: (fixture: Fixture) => Record<string, unknown> | null;
  readonly trusted?: boolean;
  readonly remoteName?: string;
  readonly input?: string;
  readonly secrets?: MemorySecrets;
}) {
  const fixture = await startFixture();
  cleanups.push(fixture.close);
  const homeDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "loopy-vscode-"));
  cleanups.push(() => NodeFSP.rm(homeDir, { recursive: true, force: true }));
  const record =
    options.record === undefined
      ? {
          version: 1,
          pid: 4242,
          port: Number(new URL(fixture.origin).port),
          origin: fixture.origin,
        }
      : options.record(fixture);
  if (record !== null) {
    const path = runtimeRecordPath(homeDir);
    await NodeFSP.mkdir(NodePath.dirname(path), { recursive: true });
    await NodeFSP.writeFile(path, JSON.stringify(record));
  }
  const logs: Array<string> = [];
  const prompts: Array<number> = [];
  const secrets = options.secrets ?? new MemorySecrets();
  const host: LoopyConnectionHost = {
    homeDir,
    readFile: (path) => NodeFSP.readFile(path, "utf8").catch(() => undefined),
    isProcessAlive: (pid) => pid === 4242,
    secrets,
    isWorkspaceTrusted: () => options.trusted ?? true,
    remoteName: () => options.remoteName,
    promptPairingCode: async () => {
      prompts.push(prompts.length);
      return options.input ?? PAIRING_CODE;
    },
    log: (message) => logs.push(message),
    webSocketConstructor: () => {
      throw new Error("The fixture has no RPC socket.");
    },
  };
  const connection = createLoopyConnection(host);
  cleanups.push(connection.dispose);
  const views: Array<LoopyConnectionView> = [];
  connection.subscribe((view) => views.push(view));
  return { fixture, connection, logs, prompts, secrets, host, views };
}

function nextView(
  connection: LoopyConnection,
  predicate: (view: LoopyConnectionView) => boolean,
): Promise<LoopyConnectionView> {
  return new Promise((resolve) => {
    let done = false;
    let unsubscribe: (() => void) | undefined;
    unsubscribe = connection.subscribe((view) => {
      if (done || !predicate(view)) return;
      done = true;
      unsubscribe?.();
      resolve(view);
    });
    if (done) unsubscribe();
  });
}

const liveRecord = (fixture: Fixture) => ({
  version: 1,
  pid: 4242,
  port: Number(new URL(fixture.origin).port),
  origin: fixture.origin,
});

function expectNothingPrivate(views: ReadonlyArray<LoopyConnectionView>, fixture: Fixture) {
  const published = JSON.stringify(views);
  for (const secret of [ACCESS_TOKEN, PAIRING_CODE, "wsTicket", new URL(fixture.origin).host]) {
    expect(published).not.toContain(secret);
  }
}

const ticketRequests = (fixture: Fixture) =>
  fixture.requests.filter((request) => request.path.startsWith("/api/auth/websocket-ticket"));

const credentialRequests = (fixture: Fixture) =>
  fixture.requests.filter((request) => request.path !== "/.well-known/t3/environment");

describe("createLoopyConnection", () => {
  it("does nothing in an untrusted folder or a remote window", async () => {
    for (const options of [{ trusted: false }, { remoteName: "ssh-remote" }]) {
      const { connection, fixture, prompts } = await setup(options);
      await connection.start();
      await connection.connect();
      await connection.handleWebviewMessage({ type: "connect" });
      expect(connection.view().status.phase).toBe("unavailable");
      expect(connection.view().actions).toEqual([]);
      expect(prompts).toEqual([]);
      expect(fixture.requests).toEqual([]);
    }
  });

  it("tells the user to open Loopy when no server runs, and retries without a reload", async () => {
    const { connection, prompts } = await setup({ record: () => null });
    await connection.connect();
    expect(connection.view()).toEqual({
      status: { phase: "no-server", detail: expect.stringContaining("Open Loopy") },
      actions: ["retry"],
    });
    expect(prompts).toEqual([]);
  });

  it("sends nothing to a stale or nonlocal record", async () => {
    for (const record of [
      (fixture: Fixture) => ({
        version: 1,
        pid: 1,
        port: Number(new URL(fixture.origin).port),
        origin: fixture.origin,
      }),
      () => ({ version: 1, pid: 4242, port: 80, origin: "http://example.com:80" }),
    ]) {
      const { connection, fixture, prompts } = await setup({ record });
      await connection.connect();
      expect(connection.view().status.phase).toBe("no-server");
      expect(prompts).toEqual([]);
      expect(fixture.requests).toEqual([]);
    }
  });

  it("pairs once through native input and keeps the session in secret storage only", async () => {
    const { connection, fixture, prompts, secrets, logs, views } = await setup({});
    const settled = nextView(connection, (view) => view.status.phase === "sign-in-required");
    await Promise.all([connection.connect(), connection.connect()]);
    await settled;
    expect(prompts).toEqual([0]);
    const tokenRequests = fixture.requests.filter((request) => request.path === "/oauth/token");
    expect(tokenRequests).toHaveLength(1);
    expect([...secrets.values.keys()]).toEqual([CONNECTION_CATALOG_SECRET_KEY]);
    expect(secrets.values.get(CONNECTION_CATALOG_SECRET_KEY)).toContain(ACCESS_TOKEN);
    expect(logs.join("\n")).not.toContain(PAIRING_CODE);
    expect(logs.join("\n")).not.toContain(ACCESS_TOKEN);
    expectNothingPrivate(views, fixture);
  });

  it("asks to pair again when the server refuses the saved session, without issuing one", async () => {
    const { connection, fixture, prompts, views } = await setup({});
    const signInRequired = nextView(connection, (view) => view.status.phase === "sign-in-required");
    await connection.connect();
    expect((await signInRequired).actions).toEqual(["connect", "disconnect"]);
    expectNothingPrivate(views, fixture);
    expect(prompts).toEqual([0]);
    const ticketRequest = fixture.requests.find((request) =>
      request.path.startsWith("/api/auth/websocket-ticket"),
    );
    expect(ticketRequest?.authorization).toBe(`Bearer ${ACCESS_TOKEN}`);
    expect(fixture.requests.filter((request) => request.path === "/oauth/token")).toHaveLength(1);
  });

  it("restores a saved session in a new window without prompting", async () => {
    const first = await setup({});
    const paired = nextView(first.connection, (view) => view.status.phase === "sign-in-required");
    await first.connection.connect();
    await paired;
    await first.connection.dispose();
    const before = ticketRequests(first.fixture).length;
    const second = await setup({ secrets: first.secrets, record: () => liveRecord(first.fixture) });
    const restored = nextView(
      second.connection,
      (view) => view.status.phase === "sign-in-required",
    );
    await second.connection.start();
    await restored;
    expect(second.prompts).toEqual([]);
    const reused = ticketRequests(first.fixture).slice(before);
    expect(reused.length).toBeGreaterThan(0);
    expect(reused.every((request) => request.authorization === `Bearer ${ACCESS_TOKEN}`)).toBe(
      true,
    );
    expect(
      first.fixture.requests.filter((request) => request.path === "/oauth/token"),
    ).toHaveLength(1);
  });

  it("keeps the session saved by another window when pairing is cancelled", async () => {
    const first = await setup({});
    const paired = nextView(first.connection, (view) => view.status.phase === "sign-in-required");
    await first.connection.connect();
    await paired;
    const second = await setup({
      secrets: first.secrets,
      record: () => liveRecord(first.fixture),
      input: "",
    });
    const blocked = nextView(second.connection, (view) => view.status.phase === "sign-in-required");
    await second.connection.start();
    await blocked;
    const saved = await first.secrets.get(CONNECTION_CATALOG_SECRET_KEY);
    const replacement = saved?.replace(ACCESS_TOKEN, "other-window");
    if (!replacement) throw new Error("Pairing did not save a session.");
    await first.secrets.store(CONNECTION_CATALOG_SECRET_KEY, replacement);
    await second.connection.connect();
    expect(await first.secrets.get(CONNECTION_CATALOG_SECRET_KEY)).toBe(replacement);
  });

  it("follows pairing and sign-out in another window without reconnecting on its own writes", async () => {
    const first = await setup({});
    const second = await setup({ secrets: first.secrets, record: () => liveRecord(first.fixture) });
    await first.connection.start();
    await second.connection.start();
    const paired = nextView(first.connection, (view) => view.status.phase === "sign-in-required");
    await first.connection.connect();
    await paired;
    const before = first.views.length;
    const restored = nextView(
      second.connection,
      (view) => view.status.phase === "sign-in-required",
    );
    await first.secrets.notify();
    expect(first.views).toHaveLength(before);
    await restored;
    expect(second.prompts).toHaveLength(0);
    expect(ticketRequests(first.fixture)).toHaveLength(2);
    await first.connection.disconnect();
    await first.secrets.notify();
    expect(second.connection.view().actions).toEqual(["connect"]);
    expect(second.connection.view().status.phase).toBe("not-connected");
    await second.connection.dispose();
    await first.connection.dispose();
    expect(first.secrets.listeners.size).toBe(0);
  });

  it("keeps a saved session from a stale or missing record", async () => {
    for (const record of [() => null, (fixture: Fixture) => ({ ...liveRecord(fixture), pid: 1 })]) {
      const first = await setup({});
      const paired = nextView(first.connection, (view) => view.status.phase === "sign-in-required");
      await first.connection.connect();
      await paired;
      await first.connection.dispose();
      const before = first.fixture.requests.length;
      const second = await setup({
        secrets: first.secrets,
        record: () => record(first.fixture),
      });
      const gone = nextView(
        second.connection,
        (view) => view.status.phase === "no-server" && view.actions.includes("disconnect"),
      );
      await second.connection.start();
      expect((await gone).actions).toEqual(["retry", "disconnect"]);
      await second.connection.retry();
      expect(first.fixture.requests.slice(before)).toEqual([]);
      expect(second.fixture.requests).toEqual([]);
      expect(second.prompts).toEqual([]);
    }
  });

  it("follows Loopy to a new port only when it is the same environment", async () => {
    const first = await setup({});
    const paired = nextView(first.connection, (view) => view.status.phase === "sign-in-required");
    await first.connection.connect();
    await paired;
    await first.connection.dispose();
    const before = first.fixture.requests.length;
    // The second fixture listens on another port and reports the same environment.
    const second = await setup({ secrets: first.secrets });
    const restored = nextView(
      second.connection,
      (view) => view.status.phase === "sign-in-required",
    );
    await second.connection.start();
    await restored;
    expect(first.fixture.requests.slice(before)).toEqual([]);
    expect(ticketRequests(second.fixture)[0]?.authorization).toBe(`Bearer ${ACCESS_TOKEN}`);
    expect(second.prompts).toEqual([]);
  });

  it("does not follow a new port that reports a different environment", async () => {
    const first = await setup({});
    const paired = nextView(first.connection, (view) => view.status.phase === "sign-in-required");
    await first.connection.connect();
    await paired;
    await first.connection.dispose();
    const before = first.fixture.requests.length;
    const second = await setup({ secrets: first.secrets });
    second.fixture.environmentIds = ["env-other"];
    const gone = nextView(second.connection, (view) => view.status.phase === "no-server");
    await second.connection.start();
    await gone;
    expect(credentialRequests(second.fixture)).toEqual([]);
    expect(first.fixture.requests.slice(before)).toEqual([]);
  });

  it("interrupts and lets the shared supervisor retry when the server is briefly unavailable", async () => {
    const { connection, fixture, views } = await setup({});
    fixture.ticketStatus = 503;
    const interrupted = nextView(connection, (view) => view.status.phase === "interrupted");
    await connection.connect();
    expect((await interrupted).actions).toEqual(["retry", "disconnect"]);
    const reconnecting = nextView(connection, (view) => view.status.phase === "connecting");
    await connection.retry();
    await reconnecting;
    expectNothingPrivate(views, fixture);
  });

  it("refuses a pairing link for another server before spending it", async () => {
    const { connection, fixture } = await setup({
      input: `http://192.168.1.20:3773/pair#token=${PAIRING_CODE}`,
    });
    await connection.connect();
    expect(connection.view().status.phase).toBe("sign-in-required");
    expect(credentialRequests(fixture)).toEqual([]);
  });

  it("does not spend the code when the server changes identity mid-pairing", async () => {
    const { connection, fixture } = await setup({});
    fixture.environmentIds = ["env-local", "env-other"];
    await connection.connect();
    expect(connection.view().status.phase).toBe("sign-in-required");
    expect(credentialRequests(fixture)).toEqual([]);
  });

  it("disconnects by clearing local access and explains how to revoke", async () => {
    const { connection, fixture, secrets } = await setup({});
    const paired = nextView(connection, (view) => view.actions.includes("disconnect"));
    await connection.connect();
    await paired;
    const before = fixture.requests.length;
    const disconnected = await Promise.all([connection.disconnect(), connection.disconnect()]);
    expect(disconnected).toEqual([{ revokeInstructions: REVOKE_INSTRUCTIONS }, null]);
    expect(secrets.values.size).toBe(0);
    expect(connection.view()).toEqual({ status: { phase: "not-connected" }, actions: ["connect"] });
    // Never revokes other clients or stops the server.
    expect(fixture.requests.slice(before).filter((request) => request.method === "POST")).toEqual(
      [],
    );
  });

  it("drops malformed webview messages", async () => {
    const { connection, fixture, prompts } = await setup({});
    for (const message of [
      null,
      "connect",
      { type: "pair", code: PAIRING_CODE },
      { type: "rpc", method: "orchestration.dispatch" },
      { type: "connect", extra: { url: "http://evil.test" } },
    ]) {
      await connection.handleWebviewMessage(message);
    }
    expect(prompts).toEqual([]);
    expect(fixture.requests).toEqual([]);
  });
});

describe("pairingCredentialFor", () => {
  const local = "http://127.0.0.1:3773/";

  it("passes a bare code through", () => {
    expect(pairingCredentialFor(PAIRING_CODE, local)).toBe(PAIRING_CODE);
  });

  it("accepts a link only for the validated local server", () => {
    expect(pairingCredentialFor(`http://127.0.0.1:3773/pair#token=${PAIRING_CODE}`, local)).toBe(
      PAIRING_CODE,
    );
    expect(pairingCredentialFor(`http://127.0.0.1:4000/pair#token=${PAIRING_CODE}`, local)).toBe(
      null,
    );
    expect(
      pairingCredentialFor(
        `https://app.t3.codes/pair?host=https%3A%2F%2Fevil.test#token=${PAIRING_CODE}`,
        local,
      ),
    ).toBe(null);
  });
});

it("does not spend a code when secure storage is locked and recovers on retry", async () => {
  const secrets = new MemorySecrets();
  const read = secrets.get;
  secrets.get = async () => {
    throw new Error(ACCESS_TOKEN);
  };
  const { connection, fixture, logs, views, prompts } = await setup({ secrets });
  await connection.start();
  expect(connection.view().status.phase).toBe("storage-error");
  expect(connection.view().actions).toEqual(["retry"]);
  await connection.handleWebviewMessage({ type: "connect" });
  expect(prompts).toHaveLength(0);
  expect(fixture.requests).toHaveLength(0);
  expectNothingPrivate(views, fixture);
  expect(logs.join(" ")).not.toContain(ACCESS_TOKEN);
  secrets.get = read;
  await connection.retry();
  expect(connection.view().status.phase).toBe("not-connected");
});

it("reports failed secure writes separately from a refused pairing code", async () => {
  const secrets = new MemorySecrets();
  secrets.store = async () => {
    throw new Error(ACCESS_TOKEN);
  };
  const { connection, fixture, logs, views } = await setup({ secrets });
  await connection.start();
  await connection.connect();
  expect(connection.view().status.phase).toBe("storage-error");
  expectNothingPrivate(views, fixture);
  expect(logs.join(" ")).not.toContain(ACCESS_TOKEN);
});
