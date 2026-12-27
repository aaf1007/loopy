/// <reference lib="dom" />
import { expect } from "e2e";
import { test, WEB, type T3Thread } from "./t3.ts";

test(
  "Dragging threads into chat splits just the target pane and keeps each draft separate",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const project = await t3.project("atlas");
    const main = await t3.thread({
      project,
      title: "Map the project",
      messages: ["Show me the project structure"],
    });
    const right = await t3.thread({
      project,
      title: "Review the changes",
      messages: ["Review my changes"],
    });
    const below = await t3.thread({
      project,
      title: "Plan the tests",
      messages: ["Which tests should I add?"],
    });
    await browser.setViewport({ width: 1052, height: 720 });
    await t3.open(main);
    const pane = (thread: T3Thread) => `[data-thread-pane$=":${thread.threadId}"]`;
    const editor = (thread: T3Thread) =>
      browser.locator(`${pane(thread)} [data-testid="composer-editor"]`);
    const box = (selector: string) =>
      browser.evaluate((selector) => {
        const { left, top, width, height } = document
          .querySelector(selector)!
          .getBoundingClientRect();
        return { left, top, width, height };
      }, selector);
    const drag = async (source: string, x: number, y: number) => {
      const start = await box(source);
      const from = { x: start.left + start.width / 2, y: start.top + start.height / 2 };
      await browser.mouse.move(from.x, from.y);
      await browser.mouse.down();
      await browser.mouse.move(from.x + 16, from.y);
      await browser.mouse.move(x, y);
    };
    const row = (thread: T3Thread) => `[data-sidebar-row$=":${thread.threadId}"]`;
    await screen.getByRole("textbox").fill("Keep my draft");
    await browser.locator(row(right)).waitFor();
    const original = await box(pane(main));
    await drag(row(right), original.left + original.width - 60, original.height / 2);
    await browser.locator('[data-thread-drop-preview="right"]').waitFor();
    await app.screenshot("preview-right");
    await browser.mouse.up();
    await editor(right).waitFor();
    const left = await box(pane(main));
    expect((await box(pane(right))).left).toBe(left.left + left.width);
    await drag(row(below), left.left + left.width / 2, left.top + left.height * 0.72);
    await browser.locator('[data-thread-drop-preview="bottom"]').waitFor();
    await app.screenshot("preview-below");
    await browser.mouse.up();
    await editor(below).waitFor();
    await expect(editor(main)).toContainText("Keep my draft");
    await editor(below).click();
    await browser.keyboard.type("Test the edge cases");
    await expect(editor(below)).toContainText("Test the edge cases");
    await expect(editor(main)).toContainText("Keep my draft");
    await browser.locator(`${pane(below)}[data-thread-pane-active=true]`).waitFor();
    const bottom = await box(pane(below));
    expect(bottom.top).toBe(left.top + (await box(pane(main))).height);
    expect(bottom.left).toBe(left.left);
    expect((await box(pane(right))).height).toBe(original.height);
    await app.screenshot("three-chats");

    await browser.setViewport({ width: 1052, height: 480 });
    await expect(editor(main)).toBeHidden();
    await expect(editor(below)).toBeVisible();
    await expect(editor(right)).toBeHidden();
    await browser.setViewport({ width: 1052, height: 720 });
    await expect(editor(main)).toBeVisible();
    await expect(editor(right)).toBeVisible();
    await expect.poll(async () => (await box(pane(below))).top).toBe(bottom.top);

    const mainRow = await box(row(main));
    await browser.mouse.move(mainRow.left + 70, mainRow.top + mainRow.height / 2);
    await browser.mouse.down();
    await browser.mouse.up();
    await browser.locator(`${pane(main)}[data-thread-pane-active=true]`).waitFor();
    await expect(editor(main)).toContainText("Keep my draft");
    await expect(editor(below)).toContainText("Test the edge cases");
    await browser.locator(`${pane(right)} [aria-label="Maximize chat pane"]`).click();
    await expect(editor(main)).toBeHidden();
    await expect(editor(right)).toBeVisible();
    await browser.locator(`${pane(right)} [aria-label="Restore chat panes"]`).click();
    await expect(editor(below)).toContainText("Test the edge cases");
    await expect(editor(main)).toBeVisible();

    const handle = '[role=separator][aria-orientation=horizontal][aria-label="Resize chat panes"]';
    await drag(handle, left.left + left.width / 2, bottom.top + 54);
    await browser.setViewport({ width: 1052, height: 840 });
    await expect.poll(async () => (await box(pane(right))).height).toBe(840);
    await browser.mouse.up();
    await expect.poll(async () => (await box(pane(below))).top).toBe(bottom.top + 54);
    await browser.locator(`${pane(below)} [aria-label="Close chat pane"]`).click();
    await browser.setViewport({ width: 1052, height: 720 });
    await expect.poll(async () => (await box(pane(main))).height).toBe(original.height);
    const other = await box(pane(right));
    await drag(row(below), other.left + other.width / 2, other.top + other.height / 2);
    await browser.locator('[data-thread-drop-preview="center"]').waitFor();
    await browser.mouse.up();
    await expect(editor(below)).toContainText("Test the edge cases");
    await expect(editor(right)).toBeHidden();
    await browser.locator(`${pane(below)} [aria-label="Close chat pane"]`).click();
    await expect.poll(async () => (await box(pane(main))).width).toBe(original.width);
    await expect(editor(main)).toContainText("Keep my draft");
    await app.screenshot("single-chat");

    await drag(row(right), original.left + 55, original.height / 2);
    await browser.locator('[data-thread-drop-preview="left"]').waitFor();
    await browser.keyboard.press("Escape");
    await browser.mouse.up();
    await expect(editor(right)).toBeHidden();
    const composer = await box("[data-thread-context-drop]");
    await drag(row(right), composer.left + 60, composer.top + 20);
    await browser.locator("[data-thread-context-over]").waitFor();
    await browser.mouse.up();
    await expect(editor(main)).toContainText("Review the changes");
    await expect(editor(right)).toBeHidden();
    await browser.evaluate((selector) => {
      const button = document.querySelector(selector)!;
      const rect = button.getBoundingClientRect();
      return button.dispatchEvent(
        new MouseEvent("contextmenu", {
          button: 2,
          bubbles: true,
          cancelable: true,
          clientX: rect.left + 60,
          clientY: rect.top + 15,
        }),
      );
    }, row(right));
    await screen.getByText("Split right", { exact: true }).tap();
    await expect(editor(right)).toBeVisible();
    const vertical = browser.locator(
      '[role=separator][aria-orientation=vertical][aria-label="Resize chat panes"]',
    );
    await vertical.press("ArrowRight");
    await expect.poll(async () => (await box(pane(main))).width).toBe(left.width + 24);
    await editor(right).click();
    await browser.keyboard.type("Check my work");
    await browser.keyboard.press("Enter");
    await expect(browser.locator(pane(right))).toContainText("second fixture turn complete");
    await expect(editor(main)).toContainText("Keep my draft");
    await app.screenshot("turn-in-right-pane");

    // Start a separate split without replacing either pane in the first one.
    await browser.locator(`${pane(right)} [aria-label="New thread in atlas"]`).click();
    const draft = browser.locator('[data-thread-pane^="draft:"] [data-testid="composer-editor"]');
    await expect(draft).toBeVisible();
    await expect(browser.locator("[data-thread-pane]")).toHaveCount(1);
    await drag(row(below), original.left + 20, original.height / 2);
    await browser.locator('[data-thread-drop-preview="left"]').waitFor();
    await browser.mouse.up();
    await expect(editor(below)).toBeVisible();
    await expect(browser.locator("[data-split-view]")).toHaveCount(2);

    // The first send can finish after focus has already moved to the other pane.
    await draft.fill("Audit the sample project");
    const otherEditor = await box(`${pane(below)} [data-testid="composer-editor"]`);
    await browser.mouse.move(otherEditor.left + 20, otherEditor.top + 20);
    await browser.keyboard.press("Enter");
    await browser.mouse.down();
    await browser.mouse.up();
    await browser.locator(`${pane(below)}[data-thread-pane-active=true]`).waitFor();
    const sent = '[data-sidebar-row][aria-label^="Audit the sample project"]';
    await browser.locator(sent).waitFor();
    await drag(sent, left.left + left.width / 2, left.top + 40);
    await browser.mouse.up();
    await expect(browser.locator("[data-thread-pane]")).toHaveCount(2);
    await browser.locator(sent).press("Enter");
    await expect(browser.locator('[data-thread-pane-active="true"]')).toContainText(
      "Audit the sample project",
    );
    await screen.getByText("Split view 1", { exact: true }).tap();
    await browser.locator(`${pane(right)}[data-thread-pane-active=true]`).waitFor();
    await expect(editor(main)).toContainText("Keep my draft");
    expect((await box(pane(main))).width).toBe(left.width + 24);
  },
);
