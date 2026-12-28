/// <reference lib="dom" />
import { expect } from "e2e";
import { test, WEB, runPromise } from "./t3.ts";
import { checkoutFixture } from "./checkoutFixture.ts";

test(
  "A saved bot chat and its worker can share a pane group without replacing an earlier split",
  WEB,
  async ({ t3, app, screen, browser }) => {
    const data = await runPromise(checkoutFixture);
    const project = await t3.project("Shop", { "checkout.html": data.html }, { omitReadme: true });
    const [first, second] = [
      await t3.thread({ project, title: "Release checklist", messages: ["First"] }),
      await t3.thread({ project, title: "Top priority", messages: ["Another"] }),
    ];
    await browser.setViewport({ width: 1500, height: 896 });
    await t3.open(first);
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    const pane = (id: string) => `[data-thread-pane$=":${id}"]`;
    const editor = (id: string) => browser.locator(`${pane(id)} [data-testid="composer-editor"]`);
    const active = (id: string) => browser.locator(`${pane(id)}[data-thread-pane-active=true]`);
    const composer = browser.locator('[data-testid="composer-editor"]');
    const panes = browser.locator("[data-thread-pane]");
    const splits = browser.locator("[data-split-view]");
    const box = (selector: string) =>
      browser.evaluate((selector) => {
        const { left, top, width, height } = document
          .querySelector(selector)!
          .getBoundingClientRect();
        return { left, top, width, height };
      }, selector);
    const row = `[data-sidebar-row$=":${second.threadId}"]`;
    await editor(first.threadId).fill("First pane notes");
    await browser.locator(row).waitFor();
    const origin = await box(row),
      target = await box(pane(first.threadId));
    const x = origin.left + origin.width / 2,
      y = origin.top + origin.height / 2;
    await browser.mouse.move(x, y);
    await browser.mouse.down();
    await browser.mouse.move(x + 16, y);
    await browser.mouse.move(target.left + target.width - 45, target.top + target.height / 2);
    await browser.locator('[data-thread-drop-preview="right"]').waitFor();
    await browser.mouse.up();
    await editor(second.threadId).fill("Focused pane notes");
    await active(second.threadId).waitFor();
    await screen.getByRole("button", /Set up Loopy/).click();
    await button("Create bot").click();
    await button("Close brief").click();
    await composer.fill("Can we plan the release?");
    await composer.press("Enter");
    await button("Stop generation").waitFor({ timeout: 60000 });
    await expect(button("Stop generation")).not.toBeVisible({ timeout: 60000 });
    const homeUrl = await browser.evaluate(() => location.pathname);
    const home = homeUrl.split("/").at(-1)!;
    await app.screenshot("home-chat");
    await editor(home).fill("Private Home notes");
    await button("New bot").click();
    await screen.getByRole("group", "Starter bots").getByRole("button", "Bolt").click();
    await button("Create bot").click();
    await button("Open Bolt Home").waitFor();
    await composer.fill("Bolt notes");
    await button("Open Loopy Home").click();
    await expect(editor(home)).toContainText("Private Home notes");
    await button("Chat tools").click();
    await button("Checkout demo").click();
    await screen.getByRole("textbox", "Bug report").fill("Guest checkout at $50");
    await screen.getByRole("combobox", "Target project").click();
    await screen.getByRole("option", "Shop").click();
    await screen.getByRole("checkbox", /Did a guest/).click();
    await button("Review request").click();
    await button("Approve once").click();
    await editor(home).fill("Keep typing while it runs");
    await expect(splits).toHaveCount(1);
    await expect(panes).toHaveCount(1);
    await button("Open Bolt Home").click();
    await expect(composer).toContainText("Bolt notes");
    await button("Open Loopy Home").click();
    await button("Open in Code").waitFor({ timeout: 30000 });
    await expect(editor(home)).toContainText("Keep typing while it runs");
    await button("Open in Code").click();
    await button("Back to Loopy").waitFor();
    const [worker] = await runPromise(data.current);
    await active(worker!).waitFor();
    await expect(panes).toHaveCount(1);
    await editor(worker!).fill("Private worker notes");
    await button("Back to Loopy").click();
    await screen
      .getByRole("article", "Guest checkout result")
      .getByText("3 checks passed")
      .waitFor({ timeout: 40000 });
    await button("Open beside").waitFor();
    await app.screenshot("ready");
    await browser.setViewport({ width: 715, height: 784 });
    await expect(button("Open beside")).toHaveCount(0);
    await button("Open in Code").click();
    await expect(editor(worker!)).toContainText("Private worker notes");
    await button("Back to Loopy").click();
    await expect(editor(home)).toContainText("Keep typing while it runs");
    await browser.setViewport({ width: 1500, height: 896 });
    await button("Open beside").click();
    await expect(splits).toHaveCount(2);
    await active(worker!).waitFor();
    await expect(editor(home)).toContainText("Keep typing while it runs");
    await expect(editor(worker!)).toContainText("Private worker notes");
    const visibleCards = screen.getByRole("article", "Guest checkout result");
    await expect(visibleCards).toHaveCount(2);
    await app.screenshot("explicit-split");
    await editor(home).click();
    await active(home).waitFor();
    await expect(visibleCards).toHaveCount(2);
    await expect(button("Open beside")).toHaveCount(0);
    await button("Focus thread").click();
    await active(worker!).waitFor();
    await expect(panes).toHaveCount(2);
    await screen.getByText("Split view 1", { exact: true }).click();
    await active(second.threadId).waitFor();
    await expect(editor(first.threadId)).toContainText("First pane notes");
    await expect(editor(second.threadId)).toContainText("Focused pane notes");
    await app.screenshot("restored");
    await screen.getByText("Split view 2", { exact: true }).click();
    await active(worker!).waitFor();
    await browser.locator(`${pane(worker!)} [aria-label="Close chat pane"]`).click();
    await expect(panes).toHaveCount(1);
    await expect(editor(home)).toContainText("Keep typing while it runs");
    await button("Open in Code").click();
    await expect(editor(worker!)).toContainText("Private worker notes");
    await expect(splits).toHaveCount(1);
    await t3.open("/settings/appearance");
    await button("Use dark mode").click();
    await browser.locator("html.dark").waitFor();
    await t3.open(homeUrl);
    await button("Open in Code").waitFor();
    await expect(editor(home)).toContainText("Keep typing while it runs");
    await browser.setViewport({ width: 390, height: 844 });
    await expect(button("Open beside")).toHaveCount(0);
    await button("Try checkout").waitFor();
    expect(await browser.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await app.screenshot("narrow-dark");
    await button("Open in Code").click();
    await expect(editor(worker!)).toContainText("Private worker notes");
    await button("Back to Loopy").click();
    await expect(editor(home)).toContainText("Keep typing while it runs");
    expect(await runPromise(data.current)).toEqual([worker]);
  },
);
