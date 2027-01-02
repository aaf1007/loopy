import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import { proof, startApp } from "./desktop.ts";

NodeTest.test(
  "local conversations remember their own draft, notes and selection across navigation",
  async (t) => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "loopy-conversations-"));
    t.after(() => NodeFSP.rm(root, { recursive: true, force: true }));
    const app = await startApp(root);
    try {
      const { page } = app;
      const field = page.getByRole("textbox", { name: "Message Loopy" });
      const menu = () => page.locator(".identity").click();
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      await field.fill("Main draft");
      await menu();
      await button("New conversation").click();
      await page.locator(".identity span").waitFor();
      NodeAssert.equal(await field.inputValue(), "");
      await field.fill("Remember I like short replies");
      await field.press("Enter");
      await page
        .locator("main")
        .getByText(/I’ll remember that/)
        .waitFor();
      await field.fill("Other draft");
      await menu();
      await proof(page, "conversations");
      await button("Main chat").click();
      await page.locator(".identity span").waitFor({ state: "detached" });
      NodeAssert.equal(await field.inputValue(), "Main draft");
      NodeAssert.equal(
        await page
          .locator("main")
          .getByText(/I’ll remember that/)
          .count(),
        0,
      );
      await menu();
      await button("Rename conversation").click();
      await page.getByLabel("Conversation name").fill("Demo prep");
      await button("Rename").click();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await menu();
      await button("Demo prep").click();
      await page.locator(".identity span").waitFor();
      NodeAssert.equal(await field.inputValue(), "Other draft");
      await menu();
      await page.locator(".chat-menu").getByText("Bot settings").click();
      NodeAssert.equal(await page.getByLabel("Private notes").inputValue(), "I like short replies");
      await button("Close").click();
    } finally {
      await app.close();
    }
    const reopened = await startApp(root);
    try {
      await reopened.page.locator(".identity").getByText("Demo prep").waitFor();
      await reopened.page
        .locator("main")
        .getByText(/I’ll remember that/)
        .waitFor();
      await reopened.page.locator(".identity").click();
      await reopened.page.getByRole("button", { name: "Delete conversation", exact: true }).click();
      await reopened.page
        .getByRole("dialog")
        .getByText("Delete conversation", { exact: true })
        .click();
      await reopened.page.locator(".identity span").waitFor({ state: "detached" });
      NodeAssert.equal(
        await reopened.page
          .locator("main")
          .getByText(/I’ll remember that/)
          .count(),
        0,
      );
    } finally {
      await reopened.close();
    }
  },
);
