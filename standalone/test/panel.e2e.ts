import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import { Library } from "../src/library.ts";
import { proof, startApp } from "./desktop.ts";

NodeTest.test(
  "opening a T3 thread keeps the bot conversation and the draft in place",
  async (t) => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "loopy-panel-"));
    t.after(() => NodeFSP.rm(root, { recursive: true, force: true }));
    await NodeFSP.mkdir(NodePath.join(root, "profile"));
    const profile = new Library(NodePath.join(root, "profile", "chats-v2.json"));
    profile.attach("loopy", { environmentId: "offline" }, "Cue", {
      threadId: "caption-check",
      projectId: "cue",
      title: "Check hidden captions",
    });
    profile.choose("loopy", null);
    const app = await startApp(root);
    t.after(() => app.close());
    const { page } = app;
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const field = page.getByRole("textbox", { name: "Message Loopy" });
    const panel = page.getByRole("region", { name: "T3 threads" });
    const text = "Keep this idea private.";
    await field.fill(text);
    await page.keyboard.press("Meta+k");
    await page.getByRole("searchbox").waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("searchbox").waitFor({ state: "hidden" });
    NodeAssert.equal(await page.locator(".sidebar-open").count(), 0);
    await page.locator("#chat-file").setInputFiles({
      name: "notes.exe",
      mimeType: "application/octet-stream",
      buffer: Buffer.from("wrong file type"),
    });
    await page.getByRole("alert").waitFor();
    await button("T3 threads").click();
    await panel.getByText("Check hidden captions").click();
    await panel.getByRole("heading", { name: "Check hidden captions" }).waitFor();
    NodeAssert.equal(await field.inputValue(), text);
    NodeAssert.ok(await panel.getByRole("textbox", { name: "Message T3" }).isDisabled());
    NodeAssert.equal(await panel.getByRole("textbox", { name: "Message T3" }).inputValue(), "");
    await button("All threads").click();
    await panel.getByText("Recent").waitFor();
    NodeAssert.equal(await panel.locator(".timeline").count(), 0);
    await page.getByRole("alert").waitFor();
    await app.resize([390, 600]);
    await page.locator("main[inert]").waitFor({ state: "attached" });
    NodeAssert.ok(await panel.getByRole("alert").isVisible());
    await button("Dismiss message").click();
    await page.getByRole("alert").waitFor({ state: "hidden" });
    await proof(page, "panel-small");
    await page.keyboard.press("Escape");
    await panel.waitFor({ state: "hidden" });
    NodeAssert.equal(await field.inputValue(), text);
    await app.resize([1120, 780]);
    await button("T3 threads").click();
    await proof(page, "panel-offline");
  },
);
