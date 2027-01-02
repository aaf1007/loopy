import * as NodeAssert from "node:assert/strict";
import * as NodeFSP from "node:fs/promises";
import * as NodeTest from "node:test";
import { inScratch } from "../src/accounts.ts";
import { proof, startApp } from "./desktop.ts";

const agent = `#!/bin/sh
case "$*" in
  "login")
    if [ -e "$HOME/pause" ]; then exec sleep 120; fi
    if [ ! -e "$HOME/expired" ]; then exit 2; fi
    rm "$HOME/expired";;
  "login status")
    if [ -e "$HOME/expired" ]; then echo "Not logged in" >&2; exit 1; fi
    echo "Logged in using ChatGPT" >&2;;
  "debug models")
    echo '{"models":[{"slug":"sample","display_name":"Sample","visibility":"list"}]}';;
  *"auth status"*)
    echo '{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty"}';;
  "exec "*)
    cat > "$HOME/codex.request"
    echo '{"type":"item.completed","item":{"type":"agent_message","text":"A short walk"}}'
    echo '{"type":"turn.completed"}';;
  *"--print"*)
    cat > "$HOME/claude.request"
    echo '{"type":"result","subtype":"success","is_error":false,"result":"An afternoon visit"}';;
  *) exit 2;;
esac`;

NodeTest.test(
  "switch providers inside chat, isolate context and keep drafts if an account expires",
  async () => {
    await inScratch(async (root) => {
      const home = root + "/home";
      await NodeFSP.mkdir(home + "/.local/bin", { recursive: true });
      for (const name of ["codex", "claude"])
        await NodeFSP.writeFile(home + "/.local/bin/" + name, agent, { mode: 0o700 });
      const app = await startApp(root);
      const { page } = app;
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      const picker = page.getByRole("button", { name: /^Chat model,/ });
      const input = page.locator("main footer textarea");
      try {
        await input.fill("Local unsent draft");
        await picker.click();
        await button("ChatGPT").click();
        await page.locator("#chat-model").selectOption("sample");
        await button("Use ChatGPT").click();
        NodeAssert.ok(await page.locator("main button.send").isDisabled());
        await button("Use draft with ChatGPT").click();
        NodeAssert.equal(await input.inputValue(), "Local unsent draft");
        await button("Chat actions").click();
        await page.locator("#chat-file").setInputFiles({
          name: "plan.md",
          mimeType: "text/markdown",
          buffer: Buffer.from("FOR CODEX ONLY"),
        });
        await input.fill("What should I do first?");
        await input.press("Enter");
        await page.locator("main .local-message").getByText("A short walk").waitFor();
        NodeAssert.match(await NodeFSP.readFile(home + "/codex.request", "utf8"), /FOR CODEX ONLY/);
        await picker.click();
        await button("Claude Code").click();
        await button("Use Claude Code").click();
        await input.fill("Suggest an outing.");
        await input.press("Enter");
        await page.locator("main .local-message").getByText("An afternoon visit").waitFor();
        const request = await NodeFSP.readFile(home + "/claude.request", "utf8");
        NodeAssert.doesNotMatch(request, /FOR CODEX ONLY|short walk/);
        await picker.click();
        await button("ChatGPT").click();
        await button("Use ChatGPT").click();
        await NodeFSP.writeFile(home + "/expired", "");
        await input.fill("Do not lose this");
        await input.press("Enter");
        await page.getByRole("alert").filter({ hasText: "codex login" }).waitFor();
        NodeAssert.equal(await input.inputValue(), "Do not lose this");
        NodeAssert.doesNotMatch(
          await NodeFSP.readFile(home + "/codex.request", "utf8"),
          /Do not lose this/,
        );
      } finally {
        await app.close();
      }
    });
  },
);

NodeTest.test("login is explicit and cancellable, then refreshes the installed agent", async () => {
  await inScratch(async (root) => {
    const home = root + "/home";
    await NodeFSP.mkdir(home + "/.local/bin", { recursive: true });
    await NodeFSP.writeFile(home + "/.local/bin/codex", agent, { mode: 0o700 });
    await NodeFSP.writeFile(home + "/expired", "");
    await NodeFSP.writeFile(home + "/pause", "");
    const app = await startApp(root);
    const button = (name: string) => app.page.getByRole("button", { name, exact: true });
    try {
      await button("Use ChatGPT or Claude").click();
      await button("Sign in through Codex").waitFor();
      NodeAssert.ok(await button("Use ChatGPT").isDisabled());
      await proof(app.page, "sign-in");
      await button("Codex setup guide").click();
      NodeAssert.equal(await app.nextURL(), "https://developers.openai.com/codex/cli/");
      await button("Sign in through Codex").click();
      await button("Cancel sign-in").click();
      await button("Sign in through Codex").waitFor();
      await NodeFSP.unlink(home + "/pause");
      await button("Sign in through Codex").click();
      await app.page.getByText("Signed in through Codex").waitFor();
      await button("Use ChatGPT").click();
      await app.page.getByRole("button", { name: /^Chat model, ChatGPT/ }).waitFor();
      await NodeAssert.rejects(NodeFSP.stat(home + "/codex.request"));
    } finally {
      await app.close();
    }
  });
});
