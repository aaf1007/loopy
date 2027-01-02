import * as NodeEvents from "node:events";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

export interface Stock {
  directory: string;
  endpoint: string;
  start: () => Promise<void>;
  stop: () => Promise<void>;
  installCLI: (home: string) => Promise<void>;
  approve: (authorizationUrl: string, access?: "read-only" | "approval-required") => Promise<void>;
  cli: (...args: string[]) => Promise<string>;
}

const timeoutMs = 45_000;
const requiredPath = (name: string) => {
  const value = process.env[name];
  if (!value || !value.startsWith("/")) throw new Error(`${name} must be an absolute path`);
  return value;
};

function run(
  command: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  limit = timeoutMs,
) {
  return new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    const child = NodeChildProcess.spawn(command, args, {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error(`${command} timed out`));
    }, limit);
    child.stdout.setEncoding("utf8").on("data", (part: string) => {
      output += part;
    });
    child.stderr.setEncoding("utf8").on("data", (part: string) => {
      output += part;
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve({ code, output });
    });
  });
}

async function freePort() {
  const server = NodeNet.createServer();
  server.listen(0, "127.0.0.1");
  await NodeEvents.EventEmitter.once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Could not reserve a loopback port");
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return address.port;
}

async function gitIdentity(env: NodeJS.ProcessEnv, key: string) {
  const result = await run("git", ["config", "--get", key], process.cwd(), env);
  const value = result.output.trim();
  if (result.code !== 0 || !value) throw new Error(`Set git ${key} before using the stock fixture`);
  return value;
}

export async function withStock<T>(
  runStock: (fixture: Stock) => Promise<T>,
  pi?: { model: string; ollama: URL },
): Promise<T> {
  const t3 = requiredPath("LOOPY_TEST_T3");
  const replay = requiredPath("LOOPY_TEST_REPLAY");
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "loopy-bots-stock-"));
  const home = NodePath.join(root, "empty-home");
  const host = NodePath.join(root, "t3-home");
  const directory = NodePath.join(root, "Cue");
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    HOME: home,
    TMPDIR: root,
    GIT_CEILING_DIRECTORIES: root,
    T3CODE_HOME: host,
    T3CODE_DISABLE_AUTO_UPDATE: "true",
    T3CODE_TELEMETRY_ENABLED: "false",
    T3CODE_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: "0",
    T3CODE_ENVIRONMENT_LABEL: "Loopy Bots test",
    NO_COLOR: "1",
  };
  let server: NodeChildProcess.ChildProcess | undefined;
  const stop = async () => {
    const child = server;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const closed = NodeEvents.EventEmitter.once(child, "close");
    const force = setTimeout(() => child.kill("SIGKILL"), 5000);
    child.kill("SIGTERM");
    try {
      await closed;
    } finally {
      clearTimeout(force);
    }
  };
  try {
    await Promise.all([NodeFSP.mkdir(home), NodeFSP.mkdir(host), NodeFSP.mkdir(directory)]);
    const [name, email] = await Promise.all([
      gitIdentity(process.env, "user.name"),
      gitIdentity(process.env, "user.email"),
    ]);
    const noModel = NodePath.join(root, "no-model");
    await NodeFSP.writeFile(
      noModel,
      "#!/bin/sh\necho 'stock fixture has no paid model' >&2\nexit 1\n",
      { mode: 0o700 },
    );
    if (pi) {
      if (pi.ollama.protocol !== "http:" || pi.ollama.hostname !== "127.0.0.1")
        throw new Error("The test model must be local.");
      const agent = NodePath.join(home, ".pi", "agent");
      env.PI_CODING_AGENT_DIR = agent;
      env.PI_OFFLINE = "1";
      env.PI_TELEMETRY = "0";
      await NodeFSP.mkdir(agent, { recursive: true });
      await NodeFSP.writeFile(
        NodePath.join(agent, "settings.json"),
        JSON.stringify({
          defaultProvider: "ollama",
          defaultModel: pi.model,
          enableInstallTelemetry: false,
        }),
      );
      await NodeFSP.writeFile(
        NodePath.join(agent, "models.json"),
        JSON.stringify({
          providers: {
            ollama: {
              baseUrl: pi.ollama.origin + "/v1",
              api: "openai-completions",
              apiKey: "ollama",
              compat: { supportsDeveloperRole: false, supportsReasoningEffort: false },
              models: [{ id: pi.model, reasoning: false, contextWindow: 16384, maxTokens: 1024 }],
            },
          },
        }),
      );
    }
    await NodeFSP.mkdir(NodePath.join(host, "userdata"), { recursive: true });
    await NodeFSP.writeFile(
      NodePath.join(host, "userdata", "settings.json"),
      JSON.stringify({
        defaultModelSelection: { instanceId: "devReplay", model: "multi-turn" },
        providerInstances: {
          devReplay: {
            displayName: "Replay (dev)",
            driver: "acpRegistry",
            config: { source: "local", commandPath: process.execPath, commandArgs: [replay] },
          },
          ...Object.fromEntries(
            ["codex", "claudeAgent", "cursor", "grok", "muse", "pi", "opencode", "antigravity"].map(
              (driver) => [
                driver,
                {
                  driver,
                  enabled: false,
                  ...(driver === "codex" ? { config: { binaryPath: noModel } } : {}),
                },
              ],
            ),
          ),
          ...(pi && {
            pi: {
              driver: "pi",
              displayName: "Pi on this Mac",
              enabled: true,
              config: {
                enabled: true,
                binaryPath: requiredPath("LOOPY_TEST_PI"),
                launchArgs:
                  "--no-extensions --no-tools --no-skills --no-context-files --offline --no-approve",
              },
            },
          }),
        },
      }),
    );
    const gitEnv = {
      ...env,
      GIT_AUTHOR_NAME: name,
      GIT_AUTHOR_EMAIL: email,
      GIT_COMMITTER_NAME: name,
      GIT_COMMITTER_EMAIL: email,
    };
    const initialized = await run("git", ["init", "-b", "main"], directory, gitEnv);
    if (initialized.code !== 0) throw new Error(`git init failed: ${initialized.output}`);
    await NodeFSP.writeFile(NodePath.join(directory, "README.md"), "# Cue\n");
    const commit = await run("git", ["add", "-A"], directory, gitEnv);
    if (commit.code !== 0) throw new Error(`git add failed: ${commit.output}`);
    const initial = await run("git", ["commit", "-m", "Initial commit"], directory, gitEnv);
    if (initial.code !== 0) throw new Error(`git commit failed: ${initial.output}`);

    const port = await freePort();
    const start = async () => {
      if (server && server.exitCode == null && !server.signalCode)
        throw new Error("Test server already running");
      server = NodeChildProcess.spawn(
        t3,
        [
          "serve",
          "--base-dir",
          host,
          "--host",
          "127.0.0.1",
          "--port",
          String(port),
          "--no-browser",
        ],
        {
          cwd: directory,
          env,
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      const child = server;
      child.stdout?.resume();
      child.stderr?.resume();
      // The stock CLI needs this atomic record, which can appear after the startup banner.
      const path = NodePath.join(host, "userdata", "server-runtime.json");
      const watcher = NodeFS.watch(NodePath.dirname(path));
      const ready = Promise.withResolvers<void>();
      const check = () => {
        if (!NodeFS.existsSync(path)) return;
        const state = JSON.parse(NodeFS.readFileSync(path, "utf8"));
        if (state.port === port && state.pid === child.pid) ready.resolve();
      };
      const exited = () => ready.reject(new Error("T3 server exited before readiness"));
      const timer = setTimeout(
        () => ready.reject(new Error("T3 server did not publish its runtime record")),
        30_000,
      );
      try {
        child.once("error", ready.reject);
        child.once("exit", exited);
        watcher.on("change", check);
        watcher.on("error", ready.reject);
        check();
        await ready.promise;
      } finally {
        watcher.close();
        clearTimeout(timer);
        child.off("exit", exited);
      }
    };
    await start();
    const cli = async (...args: string[]) => {
      const result = await run(t3, [...args, "--base-dir", host], directory, env);
      if (result.code !== 0) throw new Error(`t3 ${args[0] ?? "command"} failed: ${result.output}`);
      return result.output.trim();
    };
    await cli("project", "add", directory, "--title", "Cue");
    // Stock T3 learns a local ACP provider's model names on the first session.
    await cli(
      "thread",
      "start",
      directory,
      "Check the checkout",
      "--title",
      "Existing T3 conversation",
      "--provider",
      "devReplay",
      "--model",
      "default",
      "--wait",
    );
    const endpoint = `http://127.0.0.1:${port}/mcp`;
    const fixture: Stock = {
      directory,
      endpoint,
      start,
      stop,
      async installCLI(home) {
        const bin = NodePath.join(home, ".t3", "bin");
        await NodeFSP.mkdir(bin, { recursive: true });
        const quote = (path: string) => "'" + path.replaceAll("'", "'\\''") + "'";
        await NodeFSP.writeFile(
          NodePath.join(bin, "t3"),
          [
            "#!/bin/sh",
            'test "$*" = "mcp url --json" || exit 2',
            "export T3CODE_TELEMETRY_ENABLED=false T3CODE_HOME=" + quote(host),
            "exec " + quote(t3) + ' "$@" --base-dir "$T3CODE_HOME"',
          ].join("\n"),
          { mode: 0o700 },
        );
      },
      cli,
      approve: async (authorizationUrl, access = "approval-required") => {
        const authUrl = new URL(authorizationUrl);
        if (
          authUrl.origin !== new URL(endpoint).origin ||
          authUrl.pathname !== "/oauth/mcp/authorize"
        ) {
          throw new Error("Authorization URL is outside the stock server");
        }
        const issuedResult = await run(
          t3,
          [
            "auth",
            "pairing",
            "create",
            "--json",
            "--scope",
            "orchestration:read",
            "--scope",
            "orchestration:operate",
            "--base-dir",
            host,
          ],
          directory,
          env,
        );
        if (issuedResult.code !== 0)
          throw new Error("Could not create a stock authorization credential");
        let redirectTo: string | undefined;
        let issued: { credential?: string };
        try {
          issued = JSON.parse(issuedResult.output) as { credential?: string };
        } catch {
          throw new Error("Could not read the stock authorization credential");
        }
        if (!issued.credential) throw new Error("Missing stock authorization credential");
        const response = await fetch(new URL("/oauth/mcp/decision", endpoint), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            authorization: Object.fromEntries(authUrl.searchParams),
            decision: { _tag: "pairing-code", code: issued.credential, access },
          }),
          signal: AbortSignal.timeout(10_000),
        });
        const result = (await response.json()) as { redirectTo?: string };
        if (!response.ok || !result.redirectTo)
          throw new Error("T3 did not accept the test authorization");
        redirectTo = result.redirectTo;
        const redirect = new URL(redirectTo!);
        if (
          redirect.protocol !== "http:" ||
          redirect.hostname !== "127.0.0.1" ||
          redirect.pathname !== "/return"
        ) {
          throw new Error("T3 returned an unexpected OAuth callback");
        }
        await fetch(redirect, { redirect: "error", signal: AbortSignal.timeout(10_000) });
      },
    };
    return await runStock(fixture);
  } finally {
    await stop();
    await NodeFSP.rm(root, { recursive: true, force: true });
  }
}
