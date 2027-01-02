import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import { proof, startApp } from "./desktop.ts";

NodeTest.test(
  "a fresh profile can manage bots, isolate drafts and restart offline",
  { timeout: 60_000 },
  async () => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "loopy-bots-profile-"));
    try {
      const app = await startApp(root);
      const { page } = app;
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      try {
        await proof(page, "welcome");
        NodeAssert.deepEqual(await page.locator(".bot-row strong").allTextContents(), [
          "Loopy",
          "Bolt",
          "Scout",
          "Clover",
        ]);
        NodeAssert.equal(await page.locator("aside .branch").count(), 0);
        await button("Plan my day").click();
        NodeAssert.match(await page.locator("footer textarea").inputValue(), /plan my day/);
        NodeAssert.equal(
          await page
            .locator("footer textarea")
            .evaluate((element) => document.activeElement === element),
          true,
        );
        await page.locator("footer textarea").fill("Keep this draft with Loopy.");
        await button("Chat actions").click();
        await page.keyboard.press("Tab");
        await page.keyboard.press("Escape");
        NodeAssert.equal(await page.locator(".popup").count(), 0);
        NodeAssert.ok(await button("Chat actions").evaluate((el) => document.activeElement === el));
        await button("Chat actions").click();
        await button("Just chat").click();
        await page.locator(".draft-chip").waitFor();
        NodeAssert.equal(await page.locator(".popup").count(), 0);
        await button("Just chat").click();
        await button("New bot").click();
        await page.getByLabel("Name", { exact: true }).fill("Fern");
        await page.getByRole("dialog").getByRole("button", { name: "Clover", exact: true }).click();
        await page.getByLabel("Private notes").fill("A private note");
        await proof(page, "new-bot");
        await button("Save bot").click();
        await page.getByRole("textbox", { name: "Message Fern" }).waitFor();
        NodeAssert.equal(await page.locator("footer textarea").inputValue(), "");
        await page.getByRole("button", { name: /Loopy My everyday assistant/ }).click();
        await page.getByRole("textbox", { name: "Message Loopy" }).waitFor();
        NodeAssert.equal(
          await page.locator("footer textarea").inputValue(),
          "Keep this draft with Loopy.",
        );
        await button("Apps").click();
        await proof(page, "apps");
        await page.getByRole("button", { name: /^T3 Code/ }).click();
        await page.getByLabel("MCP URL").fill("https://example.com/invalid?token=no");
        await button("Connect in browser").click();
        await page.getByRole("alert").waitFor();
        await button("Close").click();
        await button("Settings").click();
        await page.getByLabel("Appearance").selectOption("light");
        await button("Close").click();
        await app.resize([390, 600]);
        await button("Show bots").waitFor();
        await proof(page, "narrow");
        await button("Show bots").click();
        await page.getByRole("button", { name: /Fern New conversation/ }).click();
        await page.locator(".identity").click();
        await button("Bot settings").click();
        await page.getByLabel("Private notes").waitFor();
        await proof(page, "narrow-bot");
        await button("Close").click();
      } finally {
        await app.close();
      }
      const next = await startApp(root);
      try {
        await next.page.locator(".theme-light").waitFor();
        await next.page.getByRole("textbox", { name: "Message Fern" }).waitFor();
        await next.page.locator(".identity").click();
        await next.page.getByRole("button", { name: "Bot settings", exact: true }).click();
        NodeAssert.equal(
          await next.page.getByLabel("Private notes").inputValue(),
          "A private note",
        );
        await next.page.getByRole("button", { name: "Delete bot" }).click();
        await next.page.getByRole("dialog").getByRole("button", { name: "Delete bot" }).click();
        await next.page.getByRole("textbox", { name: "Message Loopy" }).waitFor();
      } finally {
        await next.close();
      }
    } finally {
      await NodeFSP.rm(root, { recursive: true, force: true });
    }
  },
);
