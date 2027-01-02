import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTest from "node:test";
import { proof, startApp } from "./desktop.ts";

NodeTest.test("a local model can work from a private brief before T3 is connected", async (t) => {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "loopy-brief-"));
  t.after(() => NodeFSP.rm(root, { recursive: true, force: true }));
  const app = await startApp(
    root,
    process.env.OLLAMA_MODELS || NodePath.join(NodeOS.homedir(), ".ollama", "models"),
  );
  t.after(() => app.close());
  const { page } = app;
  const input = page.getByRole("textbox", { name: "Message Loopy" });
  const btn = (name: string) => page.getByRole("button", { name, exact: true });
  const remembered = page.locator("main").getByText(/I’ll remember/);
  await input.fill("Remember that I like short bullet points.");
  await input.press("Enter");
  await remembered.waitFor();
  await btn("Conversations with Loopy").click();
  await btn("New conversation").click();
  await page.locator(".identity span").waitFor();
  await input.fill("What room is my demo in? Give the room number and start time.");
  await page.locator("input[type=file]").setInputFiles({
    name: "Demo notes.md",
    mimeType: "text/markdown",
    buffer: Buffer.from(
      "The Cue demo starts at 10 am in Room 207. Play the finished video first. Then hide a caption and export the clip.",
    ),
  });
  await btn("Remove attachment").waitFor();
  await proof(page, "attachment");
  await input.press("Enter");
  await page.locator(".local-message .prose").waitFor({ timeout: 90000 });
  await proof(page, "everyday");
  NodeAssert.match(await page.locator(".local-message .prose").innerText(), /207/);
  NodeAssert.equal(await page.locator(".draft-card, .task-card").count(), 0);
  await btn("Conversations with Loopy").click();
  await btn("Main chat").click();
  await remembered.waitFor();
  NodeAssert.equal(await page.locator(".file-label").count(), 0);
});
