import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import { models } from "../src/assistant.ts";
import { Ollama } from "../src/ollama.ts";
import { proof, startApp } from "./desktop.ts";
import { withStock } from "./stock.ts";

NodeTest.test(
  "a local Pi review returns through stock T3 without sharing earlier chat",
  { timeout: 240000 },
  async (t) => {
    const model = process.env.LOOPY_TEST_MODEL;
    NodeAssert.ok(model, "Select a local Ollama model with LOOPY_TEST_MODEL");
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "bots-pi-"));
    t.after(() => NodeFSP.rm(root, { recursive: true, force: true }));
    const ollama = new Ollama(root);
    t.after(() => ollama.close());
    const request = await ollama.connect();
    NodeAssert.ok((await models(request)).includes(model));
    const check = await request("http://127.0.0.1:11434/api/show", {
      method: "POST",
      body: JSON.stringify({ model }),
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    NodeAssert.ok(check.ok);
    const info = await check.json();
    NodeAssert.ok(!info.remote_model && !info.remote_host && !info.error);
    await withStock(
      async (host) => {
        const app = await startApp(
          root,
          process.env.OLLAMA_MODELS || NodePath.join(NodeOS.homedir(), ".ollama", "models"),
        );
        const { page } = app;
        const button = (name: string) => page.getByRole("button", { name, exact: true });
        const input = page.getByRole("textbox", { name: "Message Loopy" });
        const send = async (message: string) => {
          await input.fill(message);
          await input.press("Enter");
        };
        const panel = page.locator(".work-panel");
        const launch = async (prompt: string, title: string) => {
          await send(prompt);
          await button("Review task").waitFor();
          await proof(page, "coding-proposal");
          await button("Review task").click();
          await page.getByLabel("Title", { exact: true }).fill(title);
          NodeAssert.equal(await page.getByLabel("Instructions").inputValue(), prompt);
          await page.getByLabel("Model and workspace").click();
          await page
            .getByLabel("Coding model")
            .selectOption(JSON.stringify({ instanceId: "pi", model: "ollama/" + model }));
          await page.getByLabel("Model and workspace").click();
          await proof(page, "coding-review");
          await button("Start in T3").click();
          await page.getByRole("dialog").waitFor({ state: "hidden", timeout: 35000 });
          return page.locator(".task-update", { hasText: title });
        };
        try {
          await button("Apps").click();
          await page.getByRole("button", { name: /^T3 Code/ }).click();
          await page.getByLabel("MCP URL").fill(host.endpoint);
          await button("Connect in browser").click();
          await host.approve(await app.nextURL());
          await button("Done").click();
          await button("Conversations with Loopy").click();
          await button("Bot settings").click();
          await button("Find local models").click();
          await page.getByLabel("Local Ollama model").selectOption(model);
          await page
            .getByLabel("Private notes")
            .fill("PRIVATE-NOTE. Use one sentence when possible.");
          await button("Save bot").click();

          const prior = await launch(
            "Review this JavaScript code for Cue. What does currentTime >= start && currentTime < end check? Answer in one sentence.",
            "Caption timing",
          );
          await prior.locator(".status.done").waitFor({ timeout: 90000 });
          await button("Conversations with Loopy").click();
          await button("New conversation").click();
          await page.locator(".identity span").waitFor();
          await button("Conversations with Loopy").click();
          await button("Rename conversation").click();
          await page.getByLabel("Conversation name").fill("Demo prep");
          await button("Rename").click();
          await page.getByRole("dialog").waitFor({ state: "hidden" });

          const privateMessage = "When is my Cue demo and what should I show first?";
          const brief =
            "My Cue demo starts at 10 AM in Room 207. Play the finished clip first, then hide a caption and export it again.";
          await page.locator("#chat-file").setInputFiles({
            name: "Demo plan.md",
            mimeType: "text/markdown",
            buffer: Buffer.from(brief),
          });
          await button("Remove attachment").waitFor();
          await send(privateMessage);
          await page.locator(".local-message .prose").waitFor({ timeout: 90000 });
          await button("Demo plan.md").waitFor();
          await proof(page, "chat");
          const prompt =
            "Fix this line in Cue. Use .filter() before .map() to skip captions where cue.hidden is true. Return just the corrected line.\n\nconst exported = cues.map(cue => cue.text);";
          const task = await launch(prompt, "Skip hidden captions");
          await button("T3 threads").click();
          await panel.getByText("Skip hidden captions").waitFor();
          await proof(page, "coding");
          await task.locator(".status.done").waitFor({ timeout: 90000 });
          const result = await task.locator(".prose").innerText();
          NodeAssert.match(result, /filter/);
          NodeAssert.match(result, /hidden/);
          NodeAssert.doesNotMatch(await page.locator(".bot-row.selected small").innerText(), /`/);
          const first = await page.evaluate(() => window.loopy.snapshot());
          const linked = first.local.links.find((link) => link.title === "Skip hidden captions")!;
          const received = first.feeds[linked.id]!.preview;
          NodeAssert.ok(received);
          await proof(page, "messenger");

          await panel.getByText("Skip hidden captions").click();
          const target = panel.getByRole("textbox", { name: "Message T3" });
          await target.waitFor();
          const draft = "How should I close the demo?";
          await input.fill(draft);
          const followUp =
            "If A is visible and B is hidden, what should the export contain? One sentence.";
          await target.fill(followUp);
          await target.press("Enter");
          await panel.locator(".row:not(.mine)").nth(1).waitFor({ timeout: 90000 });
          await panel.locator(".work-title .status.done").waitFor({ timeout: 90000 });
          NodeAssert.equal(await input.inputValue(), draft);
          await proof(page, "coding-thread");
          const state = await page.evaluate(async () => await window.loopy.snapshot());
          const shown = JSON.parse(await host.cli("thread", "show", linked.threadId, "--json"));
          NodeAssert.equal(shown.thread.model, "ollama/" + model);
          NodeAssert.equal(shown.thread.providerInstanceId, "pi");
          NodeAssert.equal(shown.thread.runtimeMode, "approval-required");
          NodeAssert.deepEqual(
            shown.messages
              .filter((row: { role: string }) => row.role === "user")
              .map((row: { text: string }) => row.text),
            [prompt, followUp],
          );
          const replies = shown.messages
            .filter((row: { role: string }) => row.role === "assistant")
            .map((row: { text: string }) => row.text.trim());
          NodeAssert.equal(replies.length, 2);
          NodeAssert.ok(replies[0].startsWith(received));
          const latest = state.feeds[linked.id]!.preview;
          NodeAssert.ok(latest && replies[1].startsWith(latest));
          const transcript = JSON.stringify(shown.messages);
          for (const privateText of [
            "PRIVATE-NOTE",
            privateMessage,
            draft,
            "Demo plan.md",
            "Room 207",
            brief,
          ]) {
            NodeAssert.ok(!transcript.includes(privateText), privateText);
          }
        } catch (error) {
          await proof(page, "pi-failure");
          console.error(await page.locator("[role=alert],.toast,.status.bad").allTextContents());
          throw error;
        } finally {
          await app.close();
        }
      },
      { model, ollama: new URL(check.url) },
    );
  },
);
