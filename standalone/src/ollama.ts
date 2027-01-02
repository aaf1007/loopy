import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { Problem } from "./problem.ts";

const local = "http://127.0.0.1:11434";
const binaries = [
  "/Applications/Ollama.app/Contents/Resources/ollama",
  "/opt/homebrew/bin/ollama",
  "/usr/local/bin/ollama",
];

export class Ollama {
  readonly #home: string;
  #child?: NodeChildProcess.ChildProcess;
  #starting?: Promise<string>;
  #closed = false;

  constructor(profile: string) {
    this.#home = NodePath.join(profile, "ollama");
  }

  close() {
    this.#closed = true;
    this.#child?.kill("SIGTERM");
  }

  async connect(): Promise<typeof fetch> {
    if (!this.#starting) {
      try {
        const response = await fetch(local + "/api/version", {
          redirect: "error",
          signal: AbortSignal.timeout(1500),
        });
        if (response.ok && typeof (await response.json()).version === "string") return fetch;
      } catch {
        // A CLI-only installation has no background service.
      }
    }
    if (this.#closed) throw new Problem("Ollama closed.");
    const endpoint = await (this.#starting ??= this.#launch().catch((error) => {
      this.#starting = undefined;
      throw error;
    }));
    return (url, init) => {
      const input = new URL(url instanceof Request ? url.url : url);
      if (input.origin !== local) throw new Problem("Only local models are supported.");
      return fetch(endpoint + input.pathname, { ...init, redirect: "error" });
    };
  }

  async #launch() {
    const binary = binaries.find((path) => NodeFS.existsSync(path));
    const models =
      process.env.OLLAMA_MODELS || NodePath.join(NodeOS.homedir(), ".ollama", "models");
    if (!binary || !NodeFS.existsSync(NodePath.join(models, "manifests"))) {
      throw new Problem("Install a local model in Ollama, then check again. T3 works without it.");
    }
    NodeFS.mkdirSync(this.#home, { recursive: true, mode: 0o700 });
    const child = NodeChildProcess.spawn(binary, ["serve"], {
      cwd: this.#home,
      stdio: ["ignore", "ignore", "pipe"],
      env: {
        PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
        HOME: this.#home,
        OLLAMA_MODELS: models,
        OLLAMA_HOST: "127.0.0.1:0",
        OLLAMA_NO_CLOUD: "1",
        OLLAMA_NOPRUNE: "true",
        OLLAMA_KEEP_ALIVE: "2m",
      },
    });
    this.#child = child;
    return new Promise<string>((resolve, reject) => {
      const fail = () =>
        reject(new Problem("Couldn't start the local model service. Open Ollama and try again."));
      const timer = setTimeout(() => {
        child.kill("SIGTERM");
        fail();
      }, 12_000);
      child.once("error", fail);
      child.once("close", () => {
        clearTimeout(timer);
        if (this.#child === child) {
          this.#child = undefined;
          this.#starting = undefined;
        }
        fail();
      });
      // The CLI reports its OS-assigned port on stderr. Keep draining the pipe after startup.
      let buffer = "";
      function ready(line: string) {
        buffer = (buffer + line).slice(-4096);
        const match = /Listening on 127\.0\.0\.1:(\d{1,5})\s/.exec(buffer);
        if (!match) return;
        clearTimeout(timer);
        child.stderr.off("data", ready);
        child.stderr.resume();
        resolve("http://127.0.0.1:" + match[1]);
      }
      child.stderr.setEncoding("utf8").on("data", ready);
    });
  }
}
