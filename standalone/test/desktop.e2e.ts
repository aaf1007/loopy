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
  await page.locator("aside .host").click();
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
  await page.locator("aside .branch button").filter({ hasText: "New T3 task" }).click();
  await page.locator("#project option", { hasText: "Cue" }).waitFor({ state: "attached" });
  await page.getByLabel("T3 project").selectOption({ label: "Cue" });
  await page.getByLabel("Title", { exact: true }).fill(title);
  await page.getByLabel("Instructions").fill(instructions);
  const option = JSON.stringify({ instanceId: "devReplay", model });
  if (model === "multi-turn")
    NodeAssert.equal(await page.getByLabel("Coding model").inputValue(), option);
  else await page.getByLabel("Coding model").selectOption(option);
  await proof(page, "launch");
  await button(page, "Start in T3").click();
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await page.locator(".task-card", { hasText: title }).waitFor();
}

async function openThread(page: Page, title: string) {
  await page
    .locator(".task-card", { hasText: title })
    .getByRole("button", { name: "View thread" })
    .click();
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
          await page.getByRole("button", { name: /Bolt Coding assistant/ }).click();
          await page.getByRole("heading", { name: "Work with Bolt" }).waitFor();
          await page.locator(".identity").click();
          await page
            .getByLabel("Default T3 coding model")
            .selectOption(JSON.stringify({ instanceId: "devReplay", model: "multi-turn" }));
          await button(page, "Save bot").click();
          await launch(page, title, "multi-turn", first);
          const card = page.locator(".task-card", { hasText: title });
          await card.getByText("Done").waitFor();
          await proof(page, "home");
          const list = JSON.parse(await host.cli("thread", "list", "--json"));
          const entry = list.find((item: { title: string }) => item.title === title);
          NodeAssert.ok(entry, "T3 lists the thread launched in Loopy");
          await card.getByRole("button", { name: "Open in T3" }).click();
          NodeAssert.equal(await app.nextURL(), entry.link);

          await host.cli("thread", "send", entry.threadId, peer, "--wait");
          await card.getByText("second fixture turn complete").waitFor({ timeout: 18000 });
          await openThread(page, title);
          await page.getByText("first fixture turn complete").waitFor();
          await page.getByText(peer).waitFor();
          await page.getByText("second fixture turn complete").waitFor();
          await page.getByRole("textbox", { name: "Message T3" }).fill(sent);
          await button(page, "Message T3").click();
          await page.getByText(sent).waitFor();
          await page.locator(".titlebar .status.done").waitFor();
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
          const local = await NodeFSP.readFile(NodePath.join(app.profile, "chats-v2.json"), "utf8");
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
          await button(page, "Back to Bolt").click();
          await launch(
            page,
            "Choose a direction",
            "question",
            "Check the schema before moving on.",
          );
          await openThread(page, "Choose a direction");
          const form = page.getByRole("form", { name: "Answer T3 question" });
          await form.getByRole("radio", { name: /UI flexibility/ }).check();
          await proof(page, "question");
          await button(page, "Submit answer").click();
          await form.waitFor({ state: "hidden" });
          await page.locator(".titlebar .status.done").waitFor();
          await button(page, "Unlink thread").click();
          await page.getByRole("dialog").getByRole("button", { name: "Unlink thread" }).click();
          await page.getByText("Choose a direction", { exact: true }).waitFor({ state: "hidden" });

          await launch(page, "Review changes", "approval", "Ask me about the proposed write.");
          await openThread(page, "Review changes");
          await page.getByText("T3 needs your approval").waitFor();
          NodeAssert.equal(
            await page.getByRole("button", { name: /^(approve|allow)/i }).count(),
            0,
          );
          await proof(page, "approval");
          await button(page, "Stop run").click();
          await page.locator(".titlebar .status", { hasText: /Stopped|Done/ }).waitFor();
          await page.locator("aside .host").click();
          await button(page, "Disconnect").click();
          await page.getByRole("dialog").getByRole("button", { name: "Disconnect" }).click();
          await page.locator("aside .host.disconnected").waitFor();
          NodeAssert.equal(await page.locator(".task-card").count(), 0);

          await signIn(next, host, "read-only");
          await page.locator("aside .link-existing").click();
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
