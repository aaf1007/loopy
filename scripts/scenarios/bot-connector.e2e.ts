import { expect } from "e2e";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { WS_METHODS } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as Effect from "effect/Effect";
import { T3_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

test(
  "Testing an MCP server runs only after consent and grants only selected tools",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const project = await t3.project("Ticket tools");
    const started = await t3.thread({ project, title: "Read-only access", messages: ["first"] });
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    const tool = (name: string) => screen.getByRole("checkbox", name, { exact: true });
    const inspect = () =>
      runPromise(
        Effect.gen(function* () {
          const rpc = yield* rpcClient(T3_HOME, app.baseUrl ?? "");
          const profile = yield* rpc[WS_METHODS.botsGet]({ id: botId });
          return profile.grants.flatMap((grant) => [...grant.tools]);
        }).pipe(Effect.scoped),
      );
    await browser.setViewport({ width: 1260, height: 840 });
    await t3.open(started);
    await button("New bot").click();
    await browser.locator("#bot-name").fill("Ticket reader");
    await browser.locator("#bot-soul").fill("Find blockers and list ticket IDs.");
    await button("Connectors").click();
    await button("Add MCP server").click();
    await browser.locator("#bot-server-name").fill("Sample Jira");
    await browser.locator("#bot-command").fill(await runPromise(HostProcess.ExecutablePath));
    await browser
      .locator("#bot-arguments")
      .fill(import.meta.dirname + "/fixtures/loopy-ticket-demo.mjs");
    await expect(button("Test connection")).toBeDisabled();
    await screen.getByRole("checkbox", /I trust this command/).click();
    await button("Test connection").click();
    await screen.getByText("Connected · 3 tools").waitFor();
    await app.screenshot("connected");
    await button("Save server").click();
    await expect(tool("update")).toHaveAttribute("aria-checked", "false");
    await expect(tool("search")).toHaveAttribute("aria-checked", "false");
    await tool("search").click();
    await tool("read").click();
    await app.screenshot("grant");
    await button("Create bot").click();
    await expect(
      screen.getByText("Choose Codex or Claude Code to use this bot’s tools."),
    ).toBeVisible();
    const botId = await runPromise(
      Effect.gen(function* () {
        const rpc = yield* rpcClient(T3_HOME, app.baseUrl ?? "");
        const directory = yield* rpc[WS_METHODS.botsSubscribe]({}).pipe(
          Stream.runHead,
          Effect.map(Option.getOrThrow),
        );
        return directory.bots.find((bot) => bot.name === "Ticket reader")!.id;
      }).pipe(Effect.scoped),
    );
    expect(await inspect()).toEqual(["search", "read"]);
    await button("Bot settings").click();
    await screen.getByRole("menuitem", "Connectors").click();
    await screen.getByRole("button", /Sample Jira/).click();
    await expect(tool("read")).toHaveAttribute("aria-checked", "true");
    await tool("read").click();
    await tool("search").click();
    await button("Save changes").click();
    await expect.poll(inspect).toEqual([]);
    await button("Options for Ticket reader").click();
    await screen.getByRole("menuitem", "Disable bot").click();
    await expect(screen.getByText("This bot is disabled.")).toBeVisible();
    await button("Options for Ticket reader").click();
    await screen.getByRole("menuitem", "Restore bot").click();
    await expect(screen.getByText("This bot is disabled.")).toBeHidden();
  },
);
