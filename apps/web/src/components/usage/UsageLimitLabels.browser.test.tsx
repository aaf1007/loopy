import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageWindow,
} from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { ComposerBannerStack } from "../chat/ComposerBannerStack";
import { usageLimitsBannerItem } from "../chat/ComposerUsageLimits";
import { ThreadDetailsUsage } from "../chat/ThreadDetailsUsage";

const now = Date.parse("2026-10-25T16:00:00.000Z");
const driver = ProviderDriverKind.make("antigravity");
const instanceId = ProviderInstanceId.make("antigravity");
const checkedAt = new Date(now).toISOString();

function quota(
  id: string,
  label: string,
  usedPercent: number,
  windowDurationMins: number,
): ServerProviderUsageWindow {
  return {
    id,
    label,
    kind: "other",
    usedPercent,
    windowDurationMins,
    resetsAt: new Date(now + windowDurationMins * 30_000).toISOString(),
  };
}

const windows = [
  quota("gemini-5h", "Gemini · 5-hour", 32, 300),
  quota("claude-gpt-5h", "Claude & GPT (shared) · 5-hour", 0, 300),
  quota("claude-gpt-weekly", "Claude & GPT (shared) · Weekly", 43, 10_080),
  quota("gemini-carbon-weekly", "Gemini Carbon · Weekly", 100, 10_080),
];
const limits = { checkedAt, windows };
const provider: ServerProvider = {
  instanceId,
  driver,
  enabled: true,
  installed: true,
  version: null,
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt,
  models: [],
  slashCommands: [],
  skills: [],
  usageLimits: limits,
};

const card = (
  <ThreadDetailsUsage
    providerInstanceId={instanceId}
    model={null}
    providers={[provider]}
    sources={[]}
  />
);
const banner = (
  <ComposerBannerStack
    items={[
      usageLimitsBannerItem(
        "limits",
        {
          createdAt: checkedAt,
          accounts: [{ id: "account", driver, label: "Antigravity", instanceId, limits }],
          notices: [],
        },
        EnvironmentId.make("environment"),
        () => {},
      ),
    ]}
  />
);

/** Sizes the page the way a device and the interface font setting do. */
async function setup(width: number, fontSize: number) {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  const root = document.documentElement;
  const previousFontSize = root.style.fontSize;
  await page.viewport(Math.max(width, 360), 900);
  root.style.fontSize = `${fontSize}px`;
  const container = document.createElement("div");
  container.style.width = `${width}px`;
  return {
    container,
    async [Symbol.asyncDispose]() {
      root.style.fontSize = previousFontSize;
      await page.viewport(viewport.width, viewport.height);
    },
  };
}

function textBox(element: Element) {
  const range = document.createRange();
  range.selectNodeContents(element);
  return range.getBoundingClientRect();
}

it.each([
  { surface: "thread card", ui: card, width: 280, fontSize: 16 },
  { surface: "thread card with large text", ui: card, width: 280, fontSize: 20 },
  { surface: "composer banner", ui: banner, width: 608, fontSize: 16 },
  { surface: "composer banner with large text", ui: banner, width: 608, fontSize: 20 },
  { surface: "composer banner on a phone", ui: banner, width: 336, fontSize: 16 },
  { surface: "composer banner on a phone with large text", ui: banner, width: 336, fontSize: 20 },
])("shows every limit's full name beside its reading in the $surface", async (input) => {
  await using fixture = await setup(input.width, input.fontSize);
  await using screen = await render(input.ui, { container: fixture.container });
  await expect.element(screen.getByText(windows[0]!.label, { exact: true })).toBeVisible();

  let previousBottom = Number.NEGATIVE_INFINITY;
  for (const window of windows) {
    const left = `${100 - window.usedPercent}%`;
    const label = screen.getByText(window.label, { exact: true }).element();
    const row = label.closest("a");
    const name = textBox(label);
    expect(label.scrollWidth, `${window.label} is cut off`).toBeLessThanOrEqual(label.clientWidth);
    expect(name.top, `${window.label} overlaps the row above`).toBeGreaterThanOrEqual(
      previousBottom,
    );

    // The card's row is one link; the banner's bar carries the reading as its own image.
    const bar = row
      ? row.children[1]!
      : screen.getByRole("img", { name: `${window.label}: ${left} left`, exact: false }).element();
    const barBox = bar.getBoundingClientRect();
    expect(barBox.width, `${window.label} has no usable bar`).toBeGreaterThanOrEqual(48);

    const reading = (row ?? label.parentElement!).lastElementChild!;
    expect(reading.textContent).toBe(row ? left : `${left} left`);
    expect(textBox(reading).left).toBeGreaterThanOrEqual(name.right);
    if (row) {
      const box = row.getBoundingClientRect();
      expect(name.top).toBeGreaterThanOrEqual(box.top);
      expect(name.bottom).toBeLessThanOrEqual(box.bottom);
      previousBottom = box.bottom;
    } else {
      const reset = bar.nextElementSibling!;
      expect(reset.textContent).toContain("resets in");
      expect(textBox(reset).left).toBeGreaterThanOrEqual(barBox.right);
      previousBottom = Math.max(name.bottom, textBox(reset).bottom);
    }
  }
  const bounds = fixture.container.getBoundingClientRect();
  for (const element of fixture.container.querySelectorAll("span, [role=img]")) {
    expect(element.getBoundingClientRect().right).toBeLessThanOrEqual(bounds.right);
  }
});
