import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { z } from "zod";
import { Problem } from "./problem.ts";
import { Subscription, type Account, type Engine } from "./engine.ts";

export const claudeOptions = ["--safe-mode", "--setting-sources", ""];

export function installation(engine: Engine, home = NodeOS.homedir()) {
  const dirs = [
    NodePath.join(home, ".local/bin"),
    NodePath.join(home, ".npm-global/bin"),
    NodePath.join(home, ".volta/bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    ...(engine === "codex" ? ["/Applications/Codex.app/Contents/Resources"] : []),
  ];
  const path = dirs
    .map((dir) => NodePath.join(dir, engine))
    .find((file) => {
      try {
        NodeFS.accessSync(file, NodeFS.constants.X_OK);
        return NodeFS.statSync(file).isFile();
      } catch {
        return false;
      }
    });
  if (!path) return;
  const { USER, LOGNAME, SHELL, TMPDIR, LANG } = process.env;
  return {
    engine,
    path,
    env: {
      HOME: home,
      USER,
      LOGNAME,
      SHELL,
      TMPDIR,
      LANG,
      PATH: [...dirs, "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(":"),
    },
  };
}
export type Installation = NonNullable<ReturnType<typeof installation>>;

export async function inScratch<T>(operation: (cwd: string) => Promise<T>) {
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "loopy-chat-"));
  try {
    return await operation(await NodeFSP.realpath(dir));
  } finally {
    await NodeFSP.rm(dir, { recursive: true, force: true });
  }
}

function probe(cli: Installation, cwd: string, args: string[]) {
  return new Promise<{ code: number | string | null; stdout: string; stderr: string }>(
    (resolve) => {
      NodeChildProcess.execFile(
        cli.path,
        args,
        {
          env: cli.env,
          cwd,
          timeout: 8000,
          killSignal: "SIGKILL",
          maxBuffer: 4_000_000,
          encoding: "utf8",
        },
        (error, stdout, stderr) =>
          resolve({ code: error ? (error.code ?? null) : 0, stdout, stderr }),
      ).stdin?.end();
    },
  );
}

const ClaudeStatus = z.object({
  loggedIn: z.boolean(),
  authMethod: z.string(),
  apiProvider: z.string().optional(),
});

export async function signIn(cli: Installation, cwd: string): Promise<Account["state"]> {
  const codex = cli.engine === "codex";
  const { code, stdout, stderr } = await probe(
    cli,
    cwd,
    codex ? ["login", "status"] : [...claudeOptions, "auth", "status", "--json"],
  );
  if (codex) {
    const message = stdout + "\n" + stderr;
    if (code === 0 && /^Logged in using ChatGPT\s*$/im.test(message)) return "signedIn";
    if (code === 0 && /API key/i.test(message)) return "other";
    if (/not logged in/i.test(message)) return "signedOut";
    return "unknown";
  }
  try {
    const result = ClaudeStatus.parse(JSON.parse(stdout));
    if (!result.loggedIn) return "signedOut";
    if (code !== 0) return "unknown";
    return result.authMethod === "claude.ai" && result.apiProvider === "firstParty"
      ? "signedIn"
      : "other";
  } catch {
    return "unknown";
  }
}

const Catalog = z.object({
  models: z.array(
    z.object({
      slug: z.string(),
      display_name: z.string(),
      visibility: z.string(),
    }),
  ),
});

async function choices(cli: Installation, cwd: string): Promise<Account["models"]> {
  if (cli.engine === "claude")
    return ["Haiku", "Sonnet", "Opus"].map((name) => ({ id: name.toLowerCase(), name }));
  const { stdout, code } = await probe(cli, cwd, ["debug", "models"]);
  if (code !== 0) return [];
  try {
    return Catalog.parse(JSON.parse(stdout)).models.flatMap(({ slug, display_name, visibility }) =>
      visibility === "list" && Subscription.shape.model.safeParse(slug).success
        ? [{ id: slug, name: display_name.slice(0, 100) }]
        : [],
    );
  } catch {
    return [];
  }
}

export async function account(engine: Engine, cli = installation(engine)): Promise<Account> {
  if (!cli) return { engine, state: "missing", models: [] };
  return inScratch(async (cwd) => {
    const state = await signIn(cli, cwd);
    return { engine, state, models: state === "signedIn" ? await choices(cli, cwd) : [] };
  });
}

// The installed CLI owns the browser flow. No login URLs, codes or credentials cross the bridge.
export async function startLogin(engine: Engine, signal: AbortSignal, cli = installation(engine)) {
  if (!cli) throw new Problem("Install the agent first.");
  return inScratch(async (cwd) => {
    const state = await signIn(cli, cwd);
    if (state === "signedIn" || signal.aborted) return;
    if (state !== "signedOut")
      throw new Problem("Check your account in the installed agent first.");
    const args = engine === "codex" ? ["login"] : [...claudeOptions, "auth", "login"];
    const failed = new Problem("Sign-in didn’t finish. Try the Terminal command and check again.");
    await new Promise<void>((resolve, reject) => {
      const child = NodeChildProcess.spawn(cli.path, args, {
        cwd,
        env: cli.env,
        stdio: "ignore",
        signal,
        timeout: 180_000,
        killSignal: "SIGKILL",
      });
      child.on("error", () => (signal.aborted ? resolve() : reject(failed)));
      child.on("close", (code) => (code === 0 || signal.aborted ? resolve() : reject(failed)));
    });
  });
}
