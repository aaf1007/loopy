import * as NodeModule from "node:module";
import type { CheckoutObservation, CheckoutSubtotal } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type { Browser, Page } from "playwright-core";

import packageJson from "../../../package.json" with { type: "json" };
import { CheckoutError, fixture, hash, originalRevision } from "./Checkout.ts";

const requirePlaywright = NodeModule.createRequire(import.meta.url);
export const target = {
  route: "https://checkout.invalid/guest",
  state: "guest",
  viewport: { width: 480, height: 440 },
} as const;
export const cases = [
  { subtotalCents: 4999, expectedTotalCents: 5499 },
  { subtotalCents: 5000, expectedTotalCents: 5000 },
  { subtotalCents: 5001, expectedTotalCents: 5001 },
] as const;

export const checkId = hash(
  JSON.stringify({
    test: "chromium-guest-shipping-v1",
    playwright: packageJson.dependencies["playwright-core"],
    originalRevision,
    target,
    cases,
  }),
);

const browserFailure = (cause: unknown) =>
  CheckoutError.wrap(
    cause instanceof Error && cause.name === "TimeoutError" ? "timeout" : "browser_unavailable",
  )(cause);

export const launch = Effect.fn("CheckoutBrowser.launch")(() =>
  Effect.acquireRelease(
    Effect.tryPromise({
      try: () => {
        const { chromium } = requirePlaywright(
          "playwright-core",
        ) as typeof import("playwright-core");
        return chromium.launch({
          chromiumSandbox: true,
          headless: true,
          timeout: 10_000,
          env: {},
          args: ["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND"],
        });
      },
      catch: browserFailure,
    }),
    (browser) => Effect.promise(() => browser.close()),
  ),
);

async function amount(page: Page, selector: string) {
  const field = page.locator(selector);
  const box = await field.boundingBox();
  if (
    !box ||
    box.y < 0 ||
    box.y + box.height > target.viewport.height ||
    !(await field.isVisible())
  ) {
    throw new CheckoutError({ code: "inconsistent" });
  }
  const value = /^\$(\d{1,2})\.(\d{2})$/.exec(await field.innerText());
  if (!value) throw new CheckoutError({ code: "inconsistent" });
  return Number(value[1]) * 100 + Number(value[2]);
}

async function observe(page: Page, subtotal: CheckoutSubtotal) {
  const button = page.getByRole("button", { name: `$${(subtotal / 100).toFixed(2)}`, exact: true });
  await button.click();
  const [pressed, subtotalCents, shippingCents, totalCents] = await Promise.all([
    button.getAttribute("aria-pressed"),
    amount(page, "#subtotal"),
    amount(page, "#shipping"),
    amount(page, "#total"),
  ]);
  if (
    pressed !== "true" ||
    subtotalCents !== subtotal ||
    subtotalCents + shippingCents !== totalCents
  ) {
    throw new CheckoutError({ code: "inconsistent" });
  }
  return { shippingCents, totalCents };
}

async function run(browser: Browser, html: string) {
  if (!fixture(html)) throw new CheckoutError({ code: "fixture_changed" });
  const page = await browser.newPage({
    viewport: target.viewport,
    offline: true,
    serviceWorkers: "block",
    acceptDownloads: false,
    locale: "en-US",
    deviceScaleFactor: 1,
  });
  page.setDefaultTimeout(3_000);
  let served = false;
  let unexpected = false;
  page.on("pageerror", () => {
    unexpected = true;
  });
  await page.context().route("**/*", async (route) => {
    const request = route.request();
    if (
      served ||
      request.method() !== "GET" ||
      !request.isNavigationRequest() ||
      request.frame() !== page.mainFrame() ||
      request.url() !== target.route
    ) {
      unexpected = true;
      return route.abort();
    }
    served = true;
    await route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: html,
      headers: {
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'; base-uri 'none'",
      },
    });
  });
  const response = await page.goto(target.route);
  if (
    !served ||
    !response?.ok() ||
    page.url() !== target.route ||
    (await response.text()) !== html ||
    !(await page.getByRole("heading", { name: "Guest checkout", exact: true }).isVisible())
  ) {
    throw new CheckoutError({ code: "inconsistent" });
  }

  const observations: Array<CheckoutObservation> = [];
  const captures = new Map<string, Uint8Array>();
  for (const input of cases) {
    const result = await observe(page, input.subtotalCents);
    const png = await page.screenshot({ type: "png" });
    if (
      png.length > 512 * 1024 ||
      png.length < 24 ||
      png.readUInt32BE(0) !== 0x89504e47 ||
      png.readUInt32BE(16) !== target.viewport.width ||
      png.readUInt32BE(20) !== target.viewport.height
    ) {
      throw new CheckoutError({ code: "capture_unavailable" });
    }
    const captureId = hash(png);
    captures.set(captureId, png);
    observations.push({
      ...input,
      ...result,
      passed: result.totalCents === input.expectedTotalCents,
      captureId,
    });
  }
  for (const observation of observations) {
    const repeated = await observe(page, observation.subtotalCents);
    if (repeated.totalCents !== observation.totalCents)
      throw new CheckoutError({ code: "inconsistent" });
  }
  if (unexpected || captures.size !== cases.length || page.url() !== target.route)
    throw new CheckoutError({ code: "inconsistent" });
  const passed = observations.filter((item) => item.passed).length;
  const failed = cases.length - passed;
  return {
    summary: {
      ...target,
      viewport: { ...target.viewport },
      checkId,
      browserVersion: browser.version(),
      observations,
      passed,
      failed,
      exitCode: failed === 0 ? (0 as const) : (1 as const),
    },
    captures,
  };
}

export const probe = Effect.fn("CheckoutBrowser.probe")(
  function* (html: string) {
    const browser = yield* launch();
    return yield* Effect.tryPromise({ try: () => run(browser, html), catch: browserFailure });
  },
  Effect.scoped,
  Effect.timeoutOrElse({
    duration: "30 seconds",
    orElse: () => Effect.fail(new CheckoutError({ code: "timeout" })),
  }),
);
