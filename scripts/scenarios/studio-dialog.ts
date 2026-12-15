/// <reference lib="dom" />
import type { Browser } from "@e2e-dev/web";
import { expect } from "e2e";

// The accessibility tree exposes dialogs before their opening transition finishes.
export async function waitForStudioDialog(browser: Browser) {
  await expect
    .poll(() =>
      browser.evaluate(() => {
        const popup = document.querySelector('[role="dialog"][data-open]');
        return popup !== null && getComputedStyle(popup).opacity === "1";
      }),
    )
    .toBe(true);
}
