/// <reference lib="dom" />
// @effect-diagnostics-next-line nodeBuiltinImport:off - one fixture page for the server's browser to load
import * as NodeHttp from "node:http";

import { expect } from "e2e";

import { test, WEB } from "./t3.ts";

const PAGE = `<!doctype html>
<title>Floating page</title>
<body style="margin:0;height:100vh;background:#cde">Preview page</body>`;

test(
  "A floating preview drags by its corner and reopens where it was left",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const server = NodeHttp.createServer((_request, response) => {
      response.writeHead(200, { "content-type": "text/html" });
      response.end(PAGE);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address();
      if (address === null || typeof address === "string") throw new Error("No page port.");
      const project = await t3.project("demo");
      const thread = await t3.thread({ project, title: "Preview drag", messages: ["first"] });
      await t3.open(thread);

      await screen.getByRole("button", "Toggle right panel").tap();
      await screen.getByRole("button", "Browser B").tap();
      await screen
        .getByRole("textbox", "Search or enter URL")
        .fill(`http://127.0.0.1:${address.port}/`);
      await browser.keyboard.press("Enter");
      await expect(screen.getByText("Floating page")).toBeVisible();

      const box = () =>
        browser.evaluate(() => {
          const player = document.querySelector("[data-preview-mini-player]");
          const page = player?.querySelector("canvas");
          if (!player || !page) return null;
          const { left, top, right, width, height } = player.getBoundingClientRect();
          // The frame takes the page's shape once the page draws, so measure it after that.
          if (Math.abs(width / height - page.width / page.height) > 0.02) return null;
          return { left: Math.round(left), top: Math.round(top), right: Math.round(right) };
        });
      const float = async () => {
        await screen.getByRole("button", "Float preview over chat").tap();
        await expect.poll(box, { timeout: 15_000 }).not.toBeNull();
        return (await box())!;
      };

      const start = await float();
      await app.screenshot("before-drag");

      // Inside the resting handle both before the fix (a dot) and after it (a grip).
      const handle = { x: start.right - 16, y: start.top + 16 };
      await browser.mouse.move(handle.x, handle.y);
      await browser.mouse.down();
      for (let step = 1; step <= 8; step += 1) {
        await browser.mouse.move(handle.x - step * 28, handle.y - step * 19);
      }
      await browser.mouse.up();
      await app.screenshot("after-drag");
      const drop = { left: start.left - 224, top: start.top - 152 };
      const dropped = await box();
      expect(dropped?.left).toBe(drop.left);
      expect(dropped?.top).toBe(drop.top);

      await screen.getByRole("button", "Close floating preview").tap();
      await screen.getByRole("button", "Toggle right panel").tap();
      // The streamed page can change aspect ratio when the panel opens again.
      const reopened = await float();
      expect(reopened.left).toBe(drop.left);
      expect(reopened.top).toBe(drop.top);
      await app.screenshot("after-reopen");
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  },
);
