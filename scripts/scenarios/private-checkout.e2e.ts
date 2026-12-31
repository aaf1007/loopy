import { expect } from "e2e";
import { test, WEB, runPromise } from "./t3.ts";
import { checkoutFixture } from "./checkoutFixture.ts";
test(
  "A guest checkout fix stays in Home and keeps its exact worker and both drafts",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const data = await runPromise(checkoutFixture);
    const project = await t3.project(
      "Storefront",
      { "checkout.html": data.html },
      { omitReadme: true },
    );
    await browser.setViewport({ width: 1340, height: 915 });
    await t3.open("/");
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    const composer = browser.locator('[data-testid="composer-editor"]');
    const card = screen.getByRole("article", "Guest checkout result");
    await t3.createBotHome("Nova");
    await composer.fill("Private context stays here");
    const propose = async () => {
      await button("Chat tools").click();
      await screen.getByRole("menuitem", "Checkout demo", { exact: true }).click();
      await screen.getByRole("textbox", "Bug report").fill("Guest checkout charged $55 on $50");
      await screen.getByRole("combobox", "Target project").click();
      await screen.getByRole("option", "Storefront").click();
      await expect(button("Review request")).toBeDisabled();
      await screen.getByRole("checkbox", /Did a guest/).click();
      await button("Review request").click();
      await button("Approve once").waitFor();
    };
    await propose();
    await app.screenshot("request");
    await button("Decline").click();
    await expect(card).toHaveCount(0);
    expect(await runPromise(data.current)).toHaveLength(0);
    await propose();
    await button("Approve once").click();
    await expect(card).toHaveCount(1);
    await expect(composer).toContainText("Private context stays here");
    await button("Open in Code").waitFor({ timeout: 20000 });
    await app.screenshot("working");
    await card.getByText("3 checks passed").waitFor({ timeout: 40000 });
    await button("Try checkout").click();
    await screen.getByRole("img", "Now · this worktree").waitFor({ timeout: 20000 });
    await app.screenshot("compare");
    await button("$49.99").click();
    await screen.getByRole("img", "Now · this worktree").waitFor({ timeout: 20000 });
    await button("Close preview").click();
    await button("Open in Code").click();
    await button("Back to Nova").waitFor();
    await composer.fill("Private worker draft");
    await app.screenshot("worker");
    await button("Back to Nova").click();
    await expect(composer).toContainText("Private context stays here");
    await button("Open in Code").click();
    await expect(composer).toContainText("Private worker draft");
    await runPromise(data.regress);
    await card.getByText(/Checkout changed/).waitFor();
    await expect(card.getByText("3 checks passed")).toHaveCount(0);
    await button("Back to Nova").click();
    await card.getByText(/Checkout changed/).waitFor();
    await button("Recheck").click();
    await card.getByText("2 checks failed").waitFor({ timeout: 30000 });
    await app.screenshot("regression");
    await button("Projects").click();
    await button("Open Work for Storefront").click();
    const failed = browser.locator('[data-work-group="failed"]');
    await failed.getByText("Checkout checks failed").waitFor();
    await app.screenshot("work-failure");
    await failed.getByRole("button", "Fix guest checkout").click();
    await expect(composer).toContainText("Private worker draft");
    await button("Back to Nova").click();
    await button("Request changes").click();
    await button("Repair and recheck").click();
    await card.getByText("3 checks passed").waitFor({ timeout: 30000 });
    await button("Checkout actions").click();
    await screen.getByRole("menuitem", "Keep locally").click();
    await card.getByText("Kept locally").waitFor();
    await app.screenshot("kept");
    expect(await runPromise(data.current)).toHaveLength(1);
    expect(await runPromise(data.originalContent(project))).toBe(data.html);
    await expect(composer).toContainText("Private context stays here");
  },
);
