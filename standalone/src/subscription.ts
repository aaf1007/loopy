import * as NodeChildProcess from "node:child_process";
import { z } from "zod";
import { claudeOptions, inScratch, installation, signIn, type Installation } from "./accounts.ts";
import { engineNames, statusText, type Engine, type Subscription } from "./engine.ts";
import { Problem } from "./problem.ts";

// --ignore-user-config still injects the global AGENTS files. Keep these out of personal chats.
const isolate = `(version 1) (allow default)
  (deny file-read-data (with no-log) (with errno 2)
    (literal (string-append (param "HOME") "/.codex/AGENTS.md"))
    (literal (string-append (param "HOME") "/.codex/AGENTS.override.md")))`;

function command(cli: Installation, model: string | null) {
  const selection = model ? ["--model", model] : [];
  if (cli.engine === "claude")
    return {
      file: cli.path,
      args: [
        ...claudeOptions,
        "--print",
        "--tools",
        "",
        "--no-chrome",
        "--disable-slash-commands",
        "--strict-mcp-config",
        "--no-session-persistence",
        "--permission-mode",
        "dontAsk",
        "--output-format",
        "stream-json",
        "--include-partial-messages",
        "--verbose",
        "--system-prompt",
        "You are a personal assistant inside Loopy. Answer only from the supplied conversation. No tools are available.",
        ...selection,
      ],
    };
  const off = [
    "apps",
    "plugins",
    "hooks",
    "memories",
    "shell_tool",
    "unified_exec",
    "browser_use",
    "computer_use",
    "image_generation",
    "view_image",
  ];
  return {
    file: "/usr/bin/sandbox-exec",
    args: [
      "-D",
      "HOME=" + cli.env.HOME,
      "-p",
      isolate,
      cli.path,
      "exec",
      "--ignore-user-config",
      "--skip-git-repo-check",
      "--ephemeral",
      "--no-read-memories",
      "--no-subagents",
      "--sandbox",
      "read-only",
      "--web-search",
      "disabled",
      "--json",
      "--color",
      "never",
      "-c",
      "project_doc_max_bytes=0",
      "-c",
      'history.persistence="none"',
      "-c",
      "skills.include_instructions=false",
      "-c",
      'approval_policy="never"',
      ...off.flatMap((name) => ["--disable", name]),
      ...selection,
      "-",
    ],
  };
}

function failure(engine: Engine, detail: string) {
  const name = engineNames[engine];
  if (/oauth_org_not_allowed|can't use your Claude subscription/i.test(detail))
    return new Problem(
      "Claude Code is signed in, but Anthropic declined this subscription. Check your plan or billing in Claude.",
    );
  if (/usage.limit|rate.limit|quota|too many requests|limit reached/i.test(detail))
    return new Problem(name + " reached a usage limit. Try again later or choose another model.");
  if (/unauthorized|authentication|log in|sign in|expired.token/i.test(detail))
    return new Problem("Sign in again with " + name + " and check the connection.");
  if (/model.{0,80}(not supported|not available|not found|does not exist)/i.test(detail))
    return new Problem("This model isn’t available on your plan. Choose another model.");
  if (/unknown option|unexpected argument|unknown feature|unrecognized option/i.test(detail))
    return new Problem(
      "Update " + (engine === "codex" ? "Codex" : name) + " to use it with Loopy.",
    );
  return new Problem(name + " couldn’t finish. Check your connection and plan, then try again.");
}

const Event = z.object({
  type: z.string(),
  item: z.object({ type: z.string(), text: z.string().optional() }).optional(),
  event: z
    .object({
      delta: z.object({ type: z.string().optional(), text: z.string().optional() }).nullish(),
    })
    .optional(),
  result: z.string().optional(),
  is_error: z.boolean().optional(),
  subtype: z.string().optional(),
});

export async function reply(
  choice: Subscription,
  prompt: string,
  signal: AbortSignal,
  stream: (text: string) => void,
  cli = installation(choice.engine),
) {
  const { engine } = choice;
  if (!cli) throw new Problem(statusText({ engine, state: "missing", models: [] }));
  return inScratch(async (cwd) => {
    const state = await signIn(cli, cwd);
    if (signal.aborted) throw new Problem("Reply stopped.");
    if (state !== "signedIn") throw new Problem(statusText({ engine, state, models: [] }));
    const { file, args } = command(cli, choice.model);
    return new Promise<string>((resolve, reject) => {
      let text = "";
      let done = false;
      let buffer = "";
      function line(input: string) {
        if (!input.trim()) return;
        const e = Event.parse(JSON.parse(input));
        if (engine === "codex") {
          if (e.type === "item.completed" && e.item?.type === "agent_message")
            text = e.item.text ?? "";
          else if (e.type === "turn.completed") done = true;
          else return;
        } else if (e.type === "result") {
          done = e.subtype === "success" && e.is_error === false;
          if (done) text = e.result ?? "";
          return;
        } else if (e.type === "stream_event" && e.event?.delta?.type === "text_delta") {
          text += e.event.delta.text ?? "";
        } else return;
        if (text.length > 100_000)
          throw new Problem("This answer was too long. Ask for a shorter reply.");
        if (text && !done) stream(text);
      }
      const child = NodeChildProcess.execFile(
        file,
        args,
        {
          cwd,
          env: cli.env,
          timeout: 180_000,
          killSignal: "SIGKILL",
          signal,
          maxBuffer: 4_000_000,
          encoding: "utf8",
        },
        (error, stdout, stderr) => {
          try {
            line(buffer);
            if (signal.aborted) reject(new Problem("Reply stopped."));
            else if (error || !done || !text.trim())
              reject(failure(engine, stderr + "\n" + stdout));
            else if (text.length > 100_000)
              reject(new Problem("This answer was too long. Ask for a shorter reply."));
            else resolve(text.trim());
          } catch {
            reject(failure(engine, stderr));
          }
        },
      );
      child.stdout?.on("data", (part: string) => {
        try {
          const rows = (buffer + part).split("\n");
          buffer = rows.pop() ?? "";
          for (const row of rows) line(row);
        } catch (error) {
          child.kill("SIGKILL");
          reject(error instanceof Problem ? error : failure(engine, ""));
        }
      });
      child.stdin?.on("error", () => {}).end(prompt);
    });
  });
}
