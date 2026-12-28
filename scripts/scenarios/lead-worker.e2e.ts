import { expect } from "e2e";
import { test, WEB, runPromise } from "./t3.ts";
import { checkoutFixture } from "./checkoutFixture.ts";

test(
  "A Lead can review a task, decline it or follow one worker without inheriting its rights",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const data = await runPromise(checkoutFixture);
    const project = await t3.project(
      "Storefront",
      { "checkout.html": data.html },
      { omitReadme: true },
    );
    const thread = await t3.thread({ project, title: "Ship checkout", messages: ["First"] });
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    const card = screen.getByRole("article", "Guest checkout result");
    await browser.setViewport({ width: 1310, height: 892 });
    await t3.open(thread);
    const editor = browser.locator('[data-testid="composer-editor"]');
    await editor.fill("Original release notes");
    const promote = async () => {
      await button("Thread actions for Ship checkout").click();
      await screen.getByRole("menuitem", "Promote to Lead", { exact: true }).click();
      await screen.getByRole("textbox", "Goal").fill("Review shipping");
      await button("Promote to Lead").click();
      await button("Lead").waitFor();
    };
    const propose = async (checkOnly = false) => {
      await button("Lead").click();
      await button("More Lead actions").click();
      await screen.getByRole("menuitem", "Checkout demo").click();
      await screen.getByRole("textbox", "Bug report").fill("Guest paid shipping at $50");
      await screen.getByRole("checkbox", /Did a guest/).click();
      if (checkOnly) await screen.getByRole("checkbox", /Check only/).click();
      await button("Review request").click();
      await button("Approve once").waitFor();
    };
    const stop = async () => {
      await button("Lead").click();
      await button("Stop leading").click();
      await button("Stop leading").click();
      await expect(button("Lead")).toHaveCount(0);
    };
    await promote();
    expect(await runPromise(data.current)).toHaveLength(0);
    await propose(true);
    await button("Decline").click();
    await expect(card).toHaveCount(0);
    await propose();
    await app.screenshot("lead-approval");
    expect(await runPromise(data.current)).toHaveLength(0);
    await button("Approve once").click();
    await card.getByText("3 checks passed").waitFor({ timeout: 40000 });
    await expect(editor).toContainText("Original release notes");
    await button("Open in Code").click();
    await button("Back to Lead").waitFor();
    await expect(browser.locator('[data-testid="bot-choice"]')).toHaveCount(0);
    await editor.fill("Worker notes");
    await app.screenshot("worker");
    await button("Back to Lead").click();
    await expect(editor).toContainText("Original release notes");
    await button("Lead").click();
    await button("More Lead actions").click();
    await screen.getByRole("menuitem", "Checkout demo").click();
    await screen.getByRole("textbox", "Bug report").fill("Same guest checkout");
    await screen.getByRole("checkbox", /Did a guest/).click();
    await button("Review request").click();
    await expect(button("Review request")).toHaveCount(0);
    await expect(card).toHaveCount(1);
    expect(await runPromise(data.current)).toHaveLength(1);
    await propose(true);
    await stop();
    await expect(button("Approve once")).toHaveCount(0);
    await card.getByText("Approval expired").waitFor();
    await promote();
    await expect(button("Approve once")).toHaveCount(0);
    await stop();
    await button("Open in Code").click();
    await expect(editor).toContainText("Worker notes");
    expect(await runPromise(data.current)).toHaveLength(1);
  },
);
