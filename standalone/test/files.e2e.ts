import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodeTest from "node:test";
import { inScratch } from "../src/accounts.ts";
import { Library } from "../src/library.ts";
import { startApp } from "./desktop.ts";

NodeTest.test("open and export a specific revision without losing a draft", async () => {
  await inScratch(async (root) => {
    await NodeFSP.mkdir(root + "/profile");
    const library = new Library(root + "/profile/chats-v3.json");
    const name = "Friday.md";
    for (const text of ["# Friday\n\n- Noon", "# Friday\n\n- 1 pm"]) {
      library.message("loopy", "assistant", "Your plan", { document: { name, text } });
    }
    const test = await startApp(root);
    const { app, page } = test;
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const input = page.locator("main footer textarea");
    try {
      await input.fill("Keep this draft");
      await button("Open Friday.md").last().click();
      NodeAssert.ok(await button("Revise").isDisabled());
      const selection = page.getByLabel("File version");
      await selection.selectOption({ index: 0 });
      NodeAssert.match(await page.locator(".document-body").innerText(), /Noon/);
      const dest = root + "/Friday.md";
      await app.evaluate(({ dialog }, filePath) => {
        let attempt = 0;
        dialog.showSaveDialog = async () => ({
          canceled: ++attempt === 1,
          filePath: attempt === 2 ? filePath + ".command" : filePath,
        });
      }, dest);
      await button("Save a copy").click();
      await page.locator("button.primary:enabled").waitFor();
      NodeAssert.equal(await page.getByText(/Copy saved/).count(), 0);
      await NodeAssert.rejects(NodeFSP.stat(dest));
      await button("Save a copy").click();
      await page.getByText(/Keep the .md extension/).waitFor();
      await NodeAssert.rejects(NodeFSP.stat(dest + ".command"));
      await button("Save a copy").click();
      await page.getByText(/Copy saved/).waitFor();
      NodeAssert.equal(await NodeFSP.readFile(dest, "utf8"), "# Friday\n\n- Noon");
      await button("Close").click();
      NodeAssert.equal(await input.inputValue(), "Keep this draft");
      await input.fill("");
      await button("Open Friday.md").first().click();
      await button("Revise").click();
      await button("Remove attachment").waitFor();
      NodeAssert.match(await input.inputValue(), /Revise Friday.md/);
      NodeAssert.equal(await page.locator("main .local-message").count(), 2);
    } finally {
      await test.close();
    }
  });
});
