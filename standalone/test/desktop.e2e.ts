import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import type { Page } from "playwright-core";
import { withStock, type Stock } from "./stock.ts";
import { proof, startApp } from "./desktop.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
type Desktop = Awaited<ReturnType<typeof startApp>>;

async function signIn(app: Desktop, host: Stock, access?: "read-only") {
  const { page } = app;
  await button(page, "Apps").click();
  await page.getByRole("button", { name: /^T3 Code/ }).click();
  if (access) await page.getByLabel("MCP URL").fill(host.endpoint);
  else {
    await button(page, "Find T3 on this Mac").click();
    await page.locator("input[type=url]:valid").waitFor();
    NodeAssert.equal(await page.getByLabel("MCP URL").inputValue(), host.endpoint);
  }
  await proof(page, "connect");
  await button(page, "Connect in browser").click();
  const opened = await app.nextURL();
  await host.approve(opened, access);
  await button(page, "Done").waitFor();
  await proof(page, access ? "read-only" : "connected");
  await button(page, "Done").click();
  NodeAssert.equal(
    await page.evaluate(async () => (await window.loopy.snapshot()).host.canWrite),
    !access,
  );
}

async function launch(page: Page, title: string, model: string, instructions: string) {
  await button(page, "Chat actions").click();
  await page.getByRole("main").getByRole("button", { name: "New T3 task" }).click();
  await page.locator("#project option", { hasText: "Cue" }).waitFor({ state: "attached" });
  await page.getByLabel("T3 project").selectOption({ label: "Cue" });
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByLabel("Instructions").fill(instructions);
  await page.getByLabel("Model and workspace").click();
  const option = JSON.stringify({ instanceId: "devReplay", model });
  if (model === "multi-turn")
    NodeAssert.equal(await page.getByLabel("Coding model").inputValue(), option);
  else await page.getByLabel("Coding model").selectOption(option);
  await proof(page, "launch");
  await button(page, "Start in T3").click();
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await page.locator(".task-update", { hasText: title }).waitFor();
}

async function openThread(page: Page, title: string) {
  await button(page, "View thread · " + title).click();
  await page.getByRole("button", { name: "Refresh thread" }).waitFor();
}

async function check(app: Desktop, fn: (page: Page) => Promise<void>) {
  try {
    await fn(app.page);
  } catch (error) {
    await proof(app.page, "failure");
    console.error(await app.page.locator("[role=alert]").allTextContents());
    throw error;
  } finally {
    await app.close();
  }
}

NodeTest.test(
  "the desktop client shares stock T3 tasks, questions and follow-ups across restarts",
  { timeout: 130_000 },
  async () =>
    withStock(async (host) => {
      const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "loopy-bots-desktop-"));
      const title = "Caption export";
      const first = "Check whether hidden captions are included in exports.";
      const peer = "Check the subtitle file too.";
      const sent = "Add a test for the export.";
      try {
        await host.installCLI(NodePath.join(root, "home"));
        const app = await startApp(root);
        await check(app, async (page) => {
          await signIn(app, host);
          await page.getByRole("button", { name: /Bolt Coding and reviews/ }).click();
          const botInput = page.getByRole("textbox", { name: "Message Bolt" });
          await botInput.waitFor();
          await page.locator(".identity").click();
          await button(page, "Bot settings").click();
          await page
            .getByLabel("Default T3 coding model")
            .selectOption(JSON.stringify({ instanceId: "devReplay", model: "multi-turn" }));
          await button(page, "Save bot").click();
          await launch(page, title, "multi-turn", first);
          const card = page.locator(".task-update", { hasText: title });
          await card.getByText("Done").waitFor();
          await proof(page, "home");
          const list = JSON.parse(await host.cli("thread", "list", "--json"));
          const entry = list.find((item: { title: string }) => item.title === title);
          NodeAssert.ok(entry, "T3 lists the thread launched in Loopy");
          const draft = "This draft stays with Bolt.";
          await botInput.fill(draft);
          await openThread(page, title);
          const panel = page.getByRole("region", { name: "T3 threads" });
          await panel.getByRole("button", { name: "Open in T3" }).click();
          NodeAssert.equal(await app.nextURL(), entry.link);

          await button(page, "Close T3 panel").click();
          await button(page, "Conversations with Bolt").click();
          await button(page, "New conversation").click();
          await page.locator(".identity span").waitFor();
          await botInput.fill("Private other draft");
          await host.cli("thread", "send", entry.threadId, peer, "--wait");
          await page.locator(".bot-row .unread").waitFor({ timeout: 23000 });
          NodeAssert.equal(await botInput.inputValue(), "Private other draft");
          NodeAssert.equal(await card.count(), 0);
          const update = page.locator(".update-notice");
          await update.getByText(/second fixture turn complete/).waitFor();
          await proof(page, "other-chat");
          await update.getByText(/second fixture turn complete/).click();
          await update.waitFor({ state: "hidden" });
          await page.locator(".identity span").waitFor({ state: "detached" });
          NodeAssert.equal(await botInput.inputValue(), draft);
          await card.getByText("second fixture turn complete").waitFor({ timeout: 18000 });
          await openThread(page, title);
          await panel.getByText("first fixture turn complete").waitFor();
          await page.getByText(peer).waitFor();
          await panel.getByText("second fixture turn complete").waitFor();
          NodeAssert.equal(await botInput.inputValue(), draft);
          const reply = panel.getByRole("textbox", { name: "Message T3" });
          await reply.fill(sent);
          await button(page, "All threads").click();
          await panel.getByText("Recent").waitFor();
          await panel.locator(".work-row", { hasText: title }).click();
          NodeAssert.equal(await reply.inputValue(), sent);
          NodeAssert.equal(await botInput.inputValue(), draft);
          await button(page, "Message T3").click();
          await panel.getByText(sent).waitFor();
          await panel.locator(".timeline .row:not(.mine)").nth(2).waitFor();
          await page.locator(".work-title .status.done").waitFor();
          const shown = JSON.parse(await host.cli("thread", "show", entry.threadId, "--json"));
          NodeAssert.equal(shown.thread.threadId, entry.threadId);
          NodeAssert.equal(shown.thread.runtimeMode, "approval-required");
          NodeAssert.ok(shown.thread.worktreePath);
          NodeAssert.deepEqual(
            shown.messages
              .filter((item: { role: string }) => item.role === "user")
              .map((item: { text: string }) => item.text),
            [first, peer, sent],
          );
          await proof(page, "shared-thread");
          const local = await NodeFSP.readFile(NodePath.join(app.profile, "chats-v3.json"), "utf8");
          NodeAssert.ok(!local.includes(peer) && !local.includes(first) && !local.includes(sent));
          NodeAssert.ok(
            !(await NodeFSP.readFile(NodePath.join(app.profile, "t3.bin"))).includes(host.endpoint),
          );
          const snapshot = await page.evaluate(async () => window.loopy.snapshot());
          NodeAssert.ok(!JSON.stringify(snapshot).includes("access_token"));
          NodeAssert.equal(snapshot.local.links[0]?.threadId, entry.threadId);
          await host.stop();
          await page.getByRole("button", { name: "Refresh thread" }).click();
          await page.locator("aside .host.offline").waitFor();
          await proof(page, "offline");
          await host.start();
          await page.locator("aside .host.connected").waitFor({ timeout: 20000 });
          await page.getByText(sent).waitFor();
          NodeAssert.equal(
            await page.evaluate(async () => (await window.loopy.snapshot()).local.links.length),
            1,
          );
        });

        const next = await startApp(root);
        await check(next, async (page) => {
          await page.getByText(sent).waitFor();
          NodeAssert.equal(
            await page.evaluate(
              async () =>
                (await window.loopy.snapshot()).local.bots.find((bot) => bot.id === "bolt")
                  ?.codingModel?.model,
            ),
            "multi-turn",
          );
          await button(page, "Close T3 panel").click();
          const chat = page.getByRole("textbox", { name: "Message Bolt" });
          const threadIds = async () =>
            JSON.parse(await host.cli("thread", "list", "--json"))
              .map((thread: { threadId: string }) => thread.threadId)
              .sort();
          const before = await threadIds();
          const request = "Fix the export bug in Cue. Ask me which schema to use.";
          await chat.fill("Start a T3 thread. " + request);
          await chat.press("Enter");
          await button(page, "Review task").waitFor();
          await proof(page, "suggestion");
          await button(page, "Review task").click();
          await page.getByRole("heading", { name: "What T3 will see" }).waitFor();
          NodeAssert.equal(await page.getByLabel("Instructions").inputValue(), request);
          NodeAssert.equal(await page.locator("#project option:checked").innerText(), "Cue");
          await page.getByLabel("Title", { exact: true }).press("Enter");
          await page.getByRole("heading", { name: "What T3 will see" }).waitFor();
          await button(page, "Cancel").click();
          NodeAssert.deepEqual(await threadIds(), before);
          await button(page, "Review task").click();
          await page.getByLabel("Title", { exact: true }).fill("Choose a direction");
          await page.getByLabel("Model and workspace").click();
          await page
            .getByLabel("Coding model")
            .selectOption(JSON.stringify({ instanceId: "devReplay", model: "question" }));
          await page.getByLabel("Model and workspace").click();
          await proof(page, "confirm-request");
          await button(page, "Start in T3").click();
          await page.getByRole("dialog").waitFor({ state: "hidden" });
          await button(page, "T3 threads").click();
          const work = page.locator(".work-panel");
          await work.getByText("Needs you").waitFor();
          NodeAssert.equal((await threadIds()).length, before.length + 1);
          await proof(page, "threads");
          const taskForm = (title: string) =>
            page
              .locator(".task-update", { hasText: title })
              .getByRole("form", { name: "Answer T3 question" });
          const form = taskForm("Choose a direction");
          await launch(page, "Second decision", "question", "Confirm the second change.");
          const other = taskForm("Second decision");
          await other.getByText("UI flexibility", { exact: true }).click();
          NodeAssert.equal(await form.locator("input:checked").count(), 0);
          NodeAssert.equal(await other.locator("input:checked").count(), 1);
          await other.getByRole("button", { name: "Submit answer" }).click();
          await other.waitFor({ state: "hidden" });
          await form.getByRole("radio", { name: /UI flexibility/ }).check();
          await proof(page, "question");
          await form.getByRole("button", { name: "Submit answer" }).click();
          await form.waitFor({ state: "hidden" });
          await work
            .locator(".work-row", { hasText: "Choose a direction" })
            .getByText("Done")
            .waitFor();
          NodeAssert.equal(await page.locator(".draft-card").count(), 0);
          await work.locator(".work-row", { hasText: "Choose a direction" }).click();
          await button(page, "Unlink thread").click();
          await page.getByRole("dialog").getByRole("button", { name: "Unlink thread" }).click();
          await page.getByText("Choose a direction", { exact: true }).waitFor({ state: "hidden" });

          await button(page, "Close T3 panel").click();
          await launch(page, "Review changes", "approval", "Ask me about the proposed write.");
          await page.locator("main").getByText("T3 needs your approval").waitFor();
          await openThread(page, "Review changes");
          await page.getByText("T3 needs your approval").waitFor();
          NodeAssert.equal(
            await page.getByRole("button", { name: /^(approve|allow)/i }).count(),
            0,
          );
          await proof(page, "approval");
          await button(page, "Stop run").click();
          await page.locator(".work-title .status", { hasText: /Stopped|Done/ }).waitFor();
          await button(page, "Apps").click();
          await page.getByRole("button", { name: /^T3 Code/ }).click();
          await button(page, "Disconnect").click();
          await page.getByRole("dialog").getByRole("button", { name: "Disconnect" }).click();
          await page.locator("aside .host.disconnected").waitFor();
          NodeAssert.equal(await page.locator(".task-update").count(), 0);

          await signIn(next, host, "read-only");
          await button(page, "Chat actions").click();
          await page.getByRole("main").getByRole("button", { name: "Link a thread" }).click();
          await page.getByLabel("T3 project").selectOption({ label: "Cue" });
          await page.getByLabel("Filter by title").fill("Caption");
          await button(page, "Find threads").click();
          await page.locator(".thread-result", { hasText: title }).waitFor();
          await proof(page, "link");
          await page.locator(".thread-result", { hasText: title }).click();
          await page.getByText(sent).waitFor();
          NodeAssert.equal(
            await page.getByRole("textbox", { name: "Message T3" }).isDisabled(),
            true,
          );
        });
      } finally {
        await NodeFSP.rm(root, { recursive: true, force: true });
      }
    }),
);
