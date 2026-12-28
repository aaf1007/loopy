import { prepareBriefSources } from "./briefFixtures.ts";
import { expect } from "e2e";
import { runPromise, test, WEB } from "./t3.ts";
import { threadRuntimeSettings } from "./supervisedReplay.ts";

test(
  "Loopy reads only selected projects once and links to the real approval",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const settings = await runPromise(threadRuntimeSettings);
    const data = await runPromise(prepareBriefSources);
    try {
      await runPromise(settings.supervise);
      const store = await t3.project("Storefront");
      const docs = await t3.project("Handbook");
      const other = await t3.project("Unselected");
      await t3.thread({ project: docs, title: "Guide", messages: ["First"] });
      await t3.thread({
        project: other,
        title: "Private decision",
        messages: ["First"],
        model: "approval",
      });
      const checkout = await t3.thread({
        project: store,
        title: "Guest checkout",
        messages: ["First"],
        model: "approval",
      });
      const button = (name: string) => screen.getByRole("button", name, { exact: true });
      const setup = screen.getByRole("button", /Set up Loopy/);
      await browser.setViewport({ width: 1210, height: 819 });
      await t3.open(checkout);
      await button("Approve").waitFor();
      await setup.click();
      await button("Cancel").click();
      await setup.click();
      await button("Create bot").click();
      await expect(button("Run once")).toBeDisabled();
      await button("Show example").click();
      await screen.getByText("Example only").waitFor();
      await screen.getByRole("checkbox", /Storefront/).click();
      await screen.getByRole("checkbox", /Handbook/).click();
      await button("Run once").press("Enter");
      const brief = screen.getByRole("region", "Morning brief");
      const link = brief.getByRole("button", /Guest checkout/);
      await link.waitFor();
      await expect(brief.getByText("Private decision")).toHaveCount(0);
      await app.screenshot("brief");
      await button("Change sources").click();
      await screen.getByRole("checkbox", /Customer support/).click();
      await screen.getByRole("checkbox", /Team calendar/).click();
      await screen.getByRole("textbox", "Time zone").fill(data.timeZone);
      await button("Run once").click();
      await link.waitFor();
      await brief.getByText("Proposal from Maya", { exact: true }).first().waitFor();
      await browser.locator("summary").first().click();
      await expect(screen.getByRole("textbox", "Private reply")).toHaveValue(/3:30/);
      await expect(brief.getByText("Private decision")).toHaveCount(0);
      await app.screenshot("combined-brief");
      await link.click();
      await browser.locator(`[data-thread-pane$=":${checkout.threadId}"]`).waitFor();
      await button("Approve").click();
      await expect(button("Stop generation")).not.toBeVisible({ timeout: 60000 });
      await button("Open Loopy Home").click();
      await expect(brief).toBeVisible();
      await expect(button("Chat tools")).toHaveAttribute("aria-expanded", "false");
      await screen.getByRole("checkbox", /Storefront/).click();
      await button("Run once").click();
      await brief.getByText("Nothing needs your attention in the selected projects.").waitFor();
      await button("Change sources").click();
      await button("Clear selection").click();
      await button("Show example").press("Escape");
      await expect(brief).toHaveCount(0);
    } finally {
      await runPromise(data.cleanup);
      await runPromise(settings.restore);
    }
  },
);
