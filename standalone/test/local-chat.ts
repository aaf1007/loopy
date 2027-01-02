import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import { proof, startApp } from "./desktop.ts";
import { withStock } from "./stock.ts";

NodeTest.test(
  "an installed Ollama model chats privately and drafts a task before explicit T3 launch",
  { timeout: 240_000 },
  async () => {
    const model = process.env.LOOPY_TEST_MODEL;
    NodeAssert.ok(model, "Select an installed model with LOOPY_TEST_MODEL");
    await withStock(async (host) => {
      const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "loopy-local-chat-"));
      try {
        const app = await startApp(
          root,
          process.env.OLLAMA_MODELS || NodePath.join(NodeOS.homedir(), ".ollama", "models"),
        );
        const { page } = app;
        const button = (name: string) => page.getByRole("button", { name, exact: true });
        const threads = async () => JSON.parse(await host.cli("thread", "list", "--json"));
        const before = (await threads()).length;
        try {
          await button("Conversations with Loopy").click();
          await button("Bot settings").click();
          await page.getByLabel("Private notes").fill("PRIVATE-NOTE. I like small cafés.");
          await button("Find local models").click();
          await page.getByLabel("Local Ollama model").selectOption(model);
          await button("Save bot").click();
          const input = page.locator("footer textarea");
          const coffee = "Suggest three short names for a neighborhood coffee shop.";
          await input.fill(coffee);
          await input.press("Enter");
          await page.locator(".local-message .prose").waitFor({ timeout: 90_000 });
          await proof(page, "private");
          await button("Chat actions").click();
          await button("Draft a T3 task").click();
          await input.fill("Fix the hidden captions bug in video exports. Add a regression test.");
          await input.press("Enter");
          await button("Review task").waitFor({ timeout: 90_000 });
          await proof(page, "proposal");
          await button("Review task").click();
          await page.getByLabel("MCP URL").fill(host.endpoint);
          await button("Connect in browser").click();
          await host.approve(await app.nextURL());
          await page.getByLabel("T3 project").selectOption({ label: "Cue" });
          const review = await page.getByLabel("Instructions").inputValue();
          NodeAssert.ok(review.trim().length > 0);
          NodeAssert.doesNotMatch(review, /PRIVATE-NOTE|coffee shop|café/i);
          NodeAssert.equal((await threads()).length, before);
          await page.getByLabel("Title", { exact: true }).fill("Check captions");
          const edited = review + "\nRun the focused export tests before reporting back.";
          await page.getByLabel("Instructions").fill(edited);
          await page.getByLabel("Model and workspace").click();
          await page
            .getByLabel("Coding model")
            .selectOption(JSON.stringify({ instanceId: "devReplay", model: "multi-turn" }));
          await page.getByLabel("Model and workspace").click();
          await proof(page, "review");
          await button("Start in T3").click();
          await page.locator(".task-update .status.done").waitFor();
          NodeAssert.equal(await page.locator(".draft-card").count(), 0);
          await proof(page, "handoff");
          await page.locator(".local-message .mine").first().hover();
          await page
            .locator(".local-message .mine")
            .first()
            .getByRole("button", { name: "Use message in a T3 task" })
            .click();
          NodeAssert.equal(await page.getByLabel("Instructions").inputValue(), coffee);
          await button("Cancel").click();
          const after = await threads();
          NodeAssert.equal(after.length, before + 1);
          const shown = JSON.parse(await host.cli("thread", "show", after[0].threadId, "--json"));
          NodeAssert.equal(shown.messages[0].text, edited);
          NodeAssert.ok(!JSON.stringify(shown.messages).includes(coffee));
          NodeAssert.ok(!JSON.stringify(shown.messages).includes("PRIVATE-NOTE"));
        } catch (error) {
          await proof(page, "private-failure");
          console.error(await page.locator("[role=alert], .bot-error").allTextContents());
          throw error;
        } finally {
          await app.close();
        }
      } finally {
        await NodeFSP.rm(root, { recursive: true, force: true });
      }
    });
  },
);
