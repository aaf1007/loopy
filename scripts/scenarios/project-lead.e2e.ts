/// <reference lib="dom" />
import { expect } from "e2e";
import { CommandId, ORCHESTRATION_V2_WS_METHODS as actions, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { T3_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";
import { threadRuntimeSettings } from "./supervisedReplay.ts";

test(
  "Promote, resolve an approval at its source and stop leading without losing either thread",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const settings = await runPromise(threadRuntimeSettings);
    try {
      await runPromise(settings.supervise);
      const project = await t3.project("Shop");
      const main = await t3.thread({ project, title: "Friday release", messages: ["First"] });
      const other = await t3.thread({ project, title: "Other review", messages: ["Other"] });
      const check = await t3.thread({
        project,
        title: "Checkout test",
        messages: ["Needs approval"],
        model: "approval",
      });
      const button = (name: string) => screen.getByRole("button", name, { exact: true });
      const menu = (name: string) => screen.getByRole("menuitem", name, { exact: true });
      const composer = browser.locator('[data-testid="composer-editor"]');
      await browser.setViewport({ width: 1280, height: 820 });
      await t3.open(main);
      await composer.fill("Unsent release notes");
      await button("Thread actions for Friday release").click();
      await menu("Promote to Lead").click();
      await button("Cancel").click();
      await button("Thread actions for Friday release").click();
      await menu("Promote to Lead").click();
      await screen.getByRole("textbox", "Goal").fill("Ship the checkout change");
      await screen.getByRole("checkbox", /Checkout test/).click();
      await app.screenshot("goal");
      await button("Promote to Lead").click();
      await button("Lead needs attention").waitFor();
      await expect(composer).toContainText("Unsent release notes");
      await expect(screen.getByText("Ship the checkout change")).toHaveCount(0);
      await button("Lead needs attention").click();
      await screen.getByText("Ship the checkout change").waitFor();
      await expect
        .poll(() =>
          browser.evaluate(() => {
            const lead = document.querySelector('[role="dialog"][data-open]');
            return lead !== null && getComputedStyle(lead).opacity === "1";
          }),
        )
        .toBe(true);
      await app.screenshot("lead");
      await screen.getByRole("button", /Checkout test.*Linked thread/).click();
      await browser.locator(`[data-thread-pane$=":${check.threadId}"]`).waitFor();
      await button("Approve").click();
      await expect(button("Stop generation")).not.toBeVisible({ timeout: 60000 });
      await button("Friday release, Shop").press("Enter");
      await browser.locator(`[data-thread-pane$=":${main.threadId}"]`).waitFor();
      await button("Lead").click();
      await expect(composer).toContainText("Unsent release notes");
      await button("More Lead actions").click();
      await menu("Edit Lead").click();
      await screen.getByRole("textbox", "Goal").fill("Finish shipping today");
      await screen.getByRole("checkbox", /Other review/).click();
      await runPromise(
        Effect.flatMap(rpcClient(T3_HOME, app.baseUrl ?? ""), (rpc) =>
          rpc[actions.dispatchCommand]({
            type: "thread.archive",
            threadId: ThreadId.make(other.threadId),
            commandId: CommandId.make("archive-outside"),
          }),
        ).pipe(Effect.scoped),
      );
      await button("Remove unavailable threads").waitFor();
      await expect(button("Save changes")).toBeDisabled();
      await app.screenshot("lost-link");
      await button("Remove unavailable threads").click();
      await button("Save changes").click();
      await button("Lead").click();
      await screen.getByText("Finish shipping today").waitFor();
      await button("More Lead actions").click();
      await menu("Mark complete").click();
      await button("Reopen goal").click();
      await button("Assign workers").waitFor();
      await button("Stop leading").click();
      await button("Stop leading").click();
      await expect(button("Stop leading")).toHaveCount(0);
      await button("Thread actions for Friday release").click();
      await expect(menu("Promote to Lead")).toBeVisible();
      await menu("Promote to Lead").press("Escape");
      await expect(menu("Promote to Lead")).toHaveCount(0);
      await expect(button("Lead")).toHaveCount(0);
      await expect(composer).toContainText("Unsent release notes");
      await app.screenshot("ordinary-thread");
    } finally {
      await runPromise(settings.restore);
    }
  },
);
