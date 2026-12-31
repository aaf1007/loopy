import { expect } from "e2e";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { chromium } from "playwright-core";
import { T3_HOME } from "../e2e.config.ts";
import { test, WEB, runPromise } from "./t3.ts";
import { checkoutFixture } from "./checkoutFixture.ts";

async function capture(html: string) {
  const file = await runPromise(
    Effect.map(Path.Path, (path) => path.join(T3_HOME, "guest-order.png")),
  );
  const browser = await chromium.launch({ chromiumSandbox: true, env: {} });
  try {
    const page = await browser.newPage({ viewport: { width: 480, height: 440 }, offline: true });
    await page.setContent(html);
    await page.getByRole("button", { name: "$50.00" }).click();
    await page.getByText("$55.00").waitFor();
    await page.screenshot({ path: file });
  } finally {
    await browser.close();
  }
  return file;
}

test(
  "A screenshot in a project draft can use Bolt, then check without editing",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const data = await runPromise(checkoutFixture);
    await t3.project("Shop", { "checkout.html": data.html }, { omitReadme: true });
    const file = await capture(data.html);
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    const card = screen.getByRole("article", "Guest checkout result");
    const composer = browser.locator('[data-testid="composer-editor"]');
    await browser.setViewport({ width: 1320, height: 888 });
    await t3.open("/");
    await screen
      .getByRole("button", /^(Get started|New bot or agent)$/)
      .first()
      .waitFor();
    if (await button("Get started").isVisible()) await button("Get started").click();
    await button("New bot or agent").click();
    await button("Coding agent").click();
    await screen.getByRole("dialog").getByRole("textbox", "Name", { exact: true }).fill("Bolt");
    await button("Choose project").click();
    await screen.getByRole("combobox", "Target project").click();
    await screen.getByRole("option", "Shop", { exact: true }).click();
    await button("Create agent").click();
    await screen.getByRole("textbox", "Message Bolt").waitFor();
    await button("Projects").click();
    await screen
      .getByRole("navigation", "Threads", { exact: true })
      .getByRole("button", "New thread in Shop", { exact: true })
      .click();
    await button("Choose bot").click();
    await screen.getByRole("menuitem", /Bolt/).click();
    await button("Chat tools").click();
    await screen.getByRole("menuitem", "Checkout demo").click();
    await screen
      .getByRole("region", "Private checkout")
      .getByRole("textbox", "Bug report")
      .fill("");
    await browser.locator('input[accept="image/png,image/jpeg,image/webp"]').setInputFiles(file);
    await screen.getByRole("img", "Checkout screenshot").waitFor();
    await expect(button("Review request")).toBeDisabled();
    await screen.getByRole("checkbox", /Did a guest/).click();
    await app.screenshot("screenshot-report");
    await button("Review request").click();
    await expect(card).toContainText("Bolt");
    await button("Approve once").click();
    await card.getByText("3 checks passed").waitFor({ timeout: 40000 });
    await composer.fill("Keep this project draft");
    await button("Open in Code").click();
    await button("Back to draft").waitFor();
    await expect(browser.locator('[data-testid="bot-choice"]')).toContainText("Bolt");
    await app.screenshot("named-worker");
    await button("Back to draft").click();
    await expect(composer).toContainText("Keep this project draft");
    await button("Checkout actions").click();
    await screen.getByRole("menuitem", "Dismiss").click();
    await expect(card).toHaveCount(0);
    await button("Chat tools").click();
    await screen.getByRole("menuitem", "Checkout demo").click();
    await screen.getByRole("textbox", "Bug report").fill("Check the guest total");
    await screen.getByRole("checkbox", /Did a guest/).click();
    await screen.getByRole("checkbox", /Check only/).click();
    await button("Review request").click();
    await button("Approve once").click();
    await card.getByText("Reproduced · no edits").waitFor({ timeout: 40000 });
    await expect(button("Keep locally")).toHaveCount(0);
    await expect(button("Request changes")).toHaveCount(0);
    await app.screenshot("read-only");
    const ids = await runPromise(data.current);
    expect(ids).toHaveLength(2);
    const contents = await runPromise(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        return yield* Effect.forEach(ids, (id) =>
          fs.readFileString(path.join(T3_HOME, "userdata/checkout-workers", id, "checkout.html")),
        );
      }),
    );
    expect(contents.filter((value) => value === data.html)).toHaveLength(1);
  },
);
