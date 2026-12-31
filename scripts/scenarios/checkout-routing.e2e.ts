/// <reference lib="dom" />
import { expect } from "e2e";
import { checkoutFixture } from "./checkoutFixture.ts";
import { runPromise, test, WEB } from "./t3.ts";

test(
  "A renamed checkout worker stays reachable from the bot, Projects, Inbox and search",
  WEB,
  async ({ t3, app, screen, browser }) => {
    const data = await runPromise(checkoutFixture);
    await t3.project("Shop", { "checkout.html": data.html }, { omitReadme: true });
    await browser.setViewport({ width: 1420, height: 865 });
    await t3.open("/");
    const button = (name: string) => screen.getByRole("button", name, { exact: true });
    const composer = browser.locator('[data-testid="composer-editor"]');
    await t3.createBotHome("Beacon");
    await composer.fill("Return to this Home draft");
    await button("Chat tools").click();
    await screen.getByRole("menuitem", "Checkout demo", { exact: true }).click();
    await screen.getByRole("textbox", "Bug report").fill("Guests pay $55 for a $50 order");
    await screen.getByRole("combobox", "Target project").click();
    await screen.getByRole("option", "Shop").click();
    await screen.getByRole("checkbox", /Did a guest/).click();
    await button("Review request").click();
    await button("Approve once").click();
    await button("Open in Code").click({ timeout: 30000 });
    await button("Back to Beacon").waitFor();
    const [id] = await runPromise(data.current);
    const active = browser.locator(`[data-thread-pane$=":${id}"][data-thread-pane-active=true]`);
    const row = browser.locator(`[data-sidebar-row$=":${id}"]`);
    const menu = (name: string) => screen.getByRole("menuitem", name, { exact: true });
    const card = screen.getByRole("article", "Guest checkout result");
    const renamed = "Friday shipping threshold";
    await active.waitFor({ timeout: 7000 });
    await composer.fill("Keep worker notes");
    if (await button("Projects").isVisible()) await button("Projects").click();
    await button("Thread actions for Fix guest checkout").click();
    await menu("Rename thread").click();
    const title = screen.getByRole("textbox", "Thread title");
    await title.fill(renamed);
    await title.press("Enter");
    const actions = button("Thread actions for " + renamed);
    await actions.waitFor();
    await card.getByText("3 checks passed").waitFor({ timeout: 40000 });
    const verify = async () => {
      await active.waitFor({ timeout: 7000 });
      await expect(composer).toContainText("Keep worker notes");
      await expect(card).toHaveCount(1);
      await card.getByText("3 checks passed").waitFor();
      await expect(browser.locator("[data-thread-pane]")).toHaveCount(1);
      await actions.waitFor();
    };
    const back = async () => {
      await button("Back to Beacon").click();
      if (await button("Projects").isVisible()) await button("Projects").click();
      await expect(composer).toContainText("Return to this Home draft");
      await expect(card).toHaveCount(1);
    };
    await back();
    await row.press("Enter");
    await verify();
    await button("Toggle terminal drawer").click();
    await expect(button("Toggle terminal drawer")).toHaveAttribute("aria-pressed", "true");
    await button("Toggle terminal drawer").click();
    await card.getByRole("button", "Review changes").click();
    await button("Diff scope: Uncommitted").waitFor({ timeout: 5000 });
    await button("Expand checkout.html").click({ timeout: 6000 });
    await button("Edit checkout.html").waitFor({ timeout: 5000 });
    await app.screenshot("project-diff");
    await button("Toggle right panel").click();
    await back();
    const search = screen.getByRole("combobox", "Search threads");
    await search.fill(renamed);
    await screen
      .getByRole("option", /Friday shipping threshold/)
      .first()
      .waitFor({ timeout: 5000 });
    await search.press("Enter");
    await verify();
    await back();
    await t3.open("/settings/general");
    await screen.getByRole("combobox", "Sidebar layout").click();
    await screen.getByRole("option", "Inbox", { exact: true }).click();
    const working = screen.getByRole("switch", "Working section");
    await working.click();
    await expect(working).toHaveAttribute("aria-checked", "false");
    await t3.open("/");
    if (await button("Back to chats").isVisible()) await button("Back to chats").click();
    await button("Open Beacon Home").click();
    await button("Projects").click();
    await row.press("Enter");
    await verify();
    await actions.click();
    await menu("Pin thread").click();
    await row.getByRole("button", "Unpin thread").waitFor();
    await app.screenshot("pinned-inbox");
    await actions.click();
    await menu("Unpin thread").click();
    await actions.click();
    await menu("Snooze").click();
    await screen.getByRole("menuitem", /In 1 hour/).click();
    await button("Snoozed 1").click();
    await row.press("Enter");
    await button("Wake now").click({ timeout: 5000 });
    await verify();
    await actions.click();
    await menu("Settle thread").click();
    await button("Settled 1").click();
    await row.press("Enter");
    await verify();
    await actions.click();
    await menu("Un-settle thread").click();
    await verify();
    await back();
    await t3.open("/settings/general");
    await expect(working).toHaveAttribute("aria-checked", "false");
    await working.click();
    await expect(working).toHaveAttribute("aria-checked", "true");
    await t3.open("/");
    if (await button("Back to chats").isVisible()) await button("Back to chats").click();
    await button("Open Beacon Home").click();
    await button("Open in Code").click();
    await verify();
    await app.screenshot("after-reload");
    await back();
    expect(await runPromise(data.current)).toEqual([id]);
  },
);
