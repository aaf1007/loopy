/// <reference lib="dom" />
import { expect } from "e2e";
import { ORCHESTRATION_V2_WS_METHODS, ThreadId, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { T3_HOME } from "../e2e.config.ts";
import { run } from "./shell.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

test(
  "A pre-upgrade profile keeps Home and two chats in an existing checkout independent",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const project = await t3.project("Loopy");
    const git = (...args: string[]) => runPromise(run("git", args, { cwd: project }));
    await git("worktree", "add", "-b", "loopy/sidebar", "../sidebar");
    await git("worktree", "add", "-b", "loopy/shortcuts", "../shortcuts");
    const thread = await t3.thread({ project, title: "Release notes", messages: ["first"] });
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    const send = async (prompt: string) => {
      const composer = screen.getByRole("textbox");
      await composer.fill(prompt);
      await composer.press("Enter");
      await button("Stop generation").waitFor({ timeout: 60_000 });
    };
    const client = () => rpcClient(T3_HOME, app.baseUrl ?? "");
    const projection = (id: string) =>
      runPromise(
        Effect.gen(function* () {
          const rpc = yield* client();
          return yield* rpc[ORCHESTRATION_V2_WS_METHODS.getThreadProjection]({
            threadId: ThreadId.make(id),
          });
        }).pipe(Effect.scoped),
      );
    const pathId = () => browser.evaluate(() => location.pathname.split("/").at(-1) ?? "");
    const worktree = browser.locator(
      '[data-sidebar-action-for][aria-label="New thread in loopy/sidebar"]',
    );
    // Wait for the draft's route before typing; the previous composer can still take input.
    const startInWorktree = async () => {
      const before = await pathId();
      await worktree.click();
      await expect.poll(pathId).not.toBe(before);
    };
    await browser.setViewport({ width: 1360, height: 880 });
    await t3.open(thread);
    await button("Projects").click();
    // Checkouts made outside Loopy with no threads wait behind the reveal.
    const reveal = button("Show 2 more worktrees");
    await reveal.waitFor();
    await expect(worktree).toBeHidden();
    await app.screenshot("sidebar");
    await reveal.click();
    await worktree.waitFor();
    // Before roles existed, a single profile could own both Home and project chats.
    await runPromise(
      Effect.flatMap(client(), (rpc) =>
        rpc[WS_METHODS.botsWrite]({
          type: "create",
          profile: {
            name: "Jira Scout",
            avatar: "Echo",
            enabled: true,
            modelSelection: null,
            memoryMode: "ask",
            grants: [],
            soul: "Prepare three short stand-up bullets. Link Jira tickets and flag blockers.",
          },
        }),
      ).pipe(Effect.scoped),
    );
    await button("Back to chats").click();
    await button("Open Jira Scout Home").click();
    await button("Jira Scout details").waitFor();
    await app.screenshot("home");
    await button("Options for Jira Scout").click();
    await screen.getByRole("menuitem", "Memory", { exact: true }).click();
    await button("Add note").click();
    await browser.locator("#bot-note").fill("Keep stand-up summaries to three bullets.");
    await button("Save memory").click();
    await expect(
      screen.getByRole("dialog").getByText("Keep stand-up summaries to three bullets."),
    ).toBeVisible();
    await app.screenshot("memory");
    await button("Done").click();
    await send("What should I flag at stand-up?");
    const home = await pathId();
    const first = await projection(home);
    expect(first.thread.bot?.home).toBe(true);
    expect(first.thread.bot?.projectId).toBeNull();
    // Home opens from Bots; thread lists leave it out.
    const homeRow = browser.locator(`[data-thread-item$=":${home}"]`);
    await expect(homeRow).toHaveCount(0);
    await button("Projects").click();
    if (await reveal.isVisible()) await reveal.click();
    await startInWorktree();
    await button("Choose bot").click();
    await screen.getByRole("menuitem", "Jira Scout Scenario", { exact: true }).click();
    await expect(button("Choose bot")).toContainText("Jira Scout");
    await app.screenshot("worktree-bot");
    await send("Review the sidebar changes.");
    const checkoutId = await pathId();
    const second = await projection(checkoutId);
    expect(second.thread.bot?.id).toBe(first.thread.bot?.id);
    expect(second.thread.bot?.home).toBe(false);
    expect(second.thread.worktreePath).toMatch(/\/sidebar$/);
    expect(second.thread.branch).toBe("loopy/sidebar");
    expect(second.messages.some((message) => message.text.includes("What should I flag"))).toBe(
      false,
    );
    await expect(button("Stop generation")).not.toBeVisible({ timeout: 60_000 });
    const lastTurn = () =>
      runPromise(
        Effect.flatMap(client(), (rpc) =>
          rpc[WS_METHODS.botsLastTurn]({ threadId: ThreadId.make(checkoutId) }),
        ).pipe(Effect.scoped),
      );
    expect((await lastTurn())?.versions).toHaveLength(0);
    await button("Bot settings").click();
    await screen.getByRole("menuitem", "Edit bot").click();
    await browser.locator("#bot-soul").fill("Describe blockers first, with the Jira ticket ID.");
    await button("Save changes").click();
    const updated = screen.getByText("Updated for the next turn");
    await expect(updated).toBeVisible();
    await send("Prioritize blockers in the stand-up summary.");
    await expect(button("Stop generation")).not.toBeVisible({ timeout: 60_000 });
    await expect(updated).not.toBeVisible();
    await startInWorktree();
    await expect(button("Choose bot")).not.toContainText("Jira Scout");
    await send("A second opinion");
    const other = await projection(await pathId());
    expect(other.thread.bot).toBeUndefined();
    expect(other.thread.worktreePath).toBe(second.thread.worktreePath);
    expect(other.thread.branch).toBe(second.thread.branch);
    // With its threads unsettled, loopy/sidebar stays listed; the empty checkout tucks away.
    await button("Show fewer worktrees").click();
    await expect(button("Show 1 more worktree")).toBeVisible();
    await expect(worktree).toBeVisible();
    await app.screenshot("sibling-chats");
    await expect(homeRow).toHaveCount(0);
    await button("Back to chats").click();
    await button("Open Jira Scout Home").click();
    await expect.poll(pathId).toBe(home);
    await expect(button("Thread actions for Jira Scout")).toBeVisible();
    const turn = await lastTurn();
    expect(turn?.versions).toHaveLength(1);
    expect(turn?.revision).toBeGreaterThan(second.thread.bot!.revision);
  },
);
